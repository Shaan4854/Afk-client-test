package gg.afk.jvm;

import java.util.*;

/** Persisted bot config (same field names as the Rust/Node apps' bot list). */
public class BotCfg {
    public String name = "";
    public String host = "";
    public String username = "";
    public String auth = "offline";
    public Map<String, Boolean> toggles = new LinkedHashMap<>();
    public List<Object> waypoints = new ArrayList<>();
    public List<String> saved = new ArrayList<>();
    /** Started by the user and not stopped since: restarted when the service restarts. */
    public boolean autostart = false;
}
