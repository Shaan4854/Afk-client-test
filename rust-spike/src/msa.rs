//! Microsoft login for UI-created bots: azalea-auth's device-code flow with
//! the link and user code pushed to the web UI (banner + console) instead of
//! stdout. Mirrors azalea_auth::auth + Account::microsoft including the shared
//! cache file (<home>/.minecraft/azalea-auth.json), so an account linked once
//! (here or via the CLI's MSA_EMAIL path) signs in silently afterwards.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

/// A device-code prompt waiting for the user to link, shown as the UI banner.
#[derive(Clone, serde::Serialize)]
pub struct MsaPending {
    pub code: String,
    pub uri: String,
    pub email: String,
}

static PENDING: OnceLock<Mutex<HashMap<String, MsaPending>>> = OnceLock::new();

fn pendings() -> MutexGuard<'static, HashMap<String, MsaPending>> {
    PENDING.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap()
}

pub fn pending(name: &str) -> Option<MsaPending> {
    pendings().get(name).cloned()
}

fn set_pending(name: &str, p: Option<MsaPending>) {
    let mut m = pendings();
    match p {
        Some(p) => {
            m.insert(name.to_string(), p);
        }
        None => {
            m.remove(name);
        }
    }
}

fn cache_file() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".minecraft").join("azalea-auth.json"))
}

fn account_from(
    email: &str,
    access_token: String,
    profile: azalea_auth::ProfileResponse,
) -> azalea::Account {
    azalea::Account::from_minecraft_auth(email, access_token, profile)
}

/// Interactive half of azalea_auth::auth: fetch a device code, show it in the
/// UI, then wait for the user to link. Aborted by `cancel` (bot Stop).
async fn interactive(
    bot: &str,
    email: &str,
    client: &reqwest::Client,
    cancel: &Arc<tokio::sync::Notify>,
) -> Result<azalea_auth::cache::ExpiringValue<azalea_auth::AccessTokenResponse>, String> {
    let dc = azalea_auth::get_ms_link_code(client, None, None)
        .await
        .map_err(|e| format!("getting the Microsoft device code failed: {e}"))?;
    set_pending(
        bot,
        Some(MsaPending {
            code: dc.user_code.clone(),
            uri: dc.verification_uri.clone(),
            email: email.to_string(),
        }),
    );
    crate::webui::log_push(
        bot,
        "system",
        &format!(
            "msa: open {} and enter the code {} (for {})",
            dc.verification_uri, dc.user_code, email
        ),
    );
    let fut = azalea_auth::get_ms_auth_token(client, dc, None);
    tokio::pin!(fut);
    let r = tokio::select! {
        r = &mut fut => r.map_err(|e| format!("Microsoft sign-in did not complete: {e}")),
        _ = cancel.notified() => Err("sign-in cancelled (bot stopped)".to_string()),
    };
    set_pending(bot, None);
    r
}

/// Sign a UI bot in with a Microsoft account, surfacing any device-code
/// prompt in the web UI. Returns the online-mode account to connect with;
/// its profile name is the real gamertag, not the email.
pub async fn ui_account(
    bot: &str,
    email: &str,
    cancel: &Arc<tokio::sync::Notify>,
) -> Result<azalea::Account, String> {
    let cache = cache_file().ok_or_else(|| "no HOME for the auth cache".to_string())?;
    let cached = azalea_auth::cache::get_account_in_cache(&cache, email).await;
    if let Some(acc) = &cached {
        if !acc.mca.is_expired() {
            return Ok(account_from(
                email,
                acc.mca.data.access_token.clone(),
                acc.profile.clone(),
            ));
        }
    }
    let client = reqwest::Client::new();
    let mut msa = if let Some(acc) = cached {
        acc.msa
    } else {
        interactive(bot, email, &client, cancel).await?
    };
    if msa.is_expired() {
        match azalea_auth::refresh_ms_auth_token(&client, &msa.data.refresh_token, None, None).await
        {
            Ok(new) => msa = new,
            Err(_) => {
                msa = interactive(bot, email, &client, cancel).await?;
            }
        }
    }
    let res = azalea_auth::get_minecraft_token(&client, &msa.data.access_token)
        .await
        .map_err(|e| format!("getting the Minecraft token failed: {e}"))?;
    let profile = azalea_auth::get_profile(&client, &res.minecraft_access_token)
        .await
        .map_err(|e| format!("getting the Minecraft profile failed (does this account own Minecraft?): {e}"))?;
    if let Err(e) = azalea_auth::cache::set_account_in_cache(
        &cache,
        email,
        azalea_auth::cache::CachedAccount {
            email: email.to_string(),
            mca: res.mca,
            msa,
            xbl: res.xbl,
            profile: profile.clone(),
        },
    )
    .await
    {
        crate::webui::log_push(bot, "error", &format!("msa: could not write the auth cache: {e}"));
    }
    Ok(account_from(email, res.minecraft_access_token, profile))
}
