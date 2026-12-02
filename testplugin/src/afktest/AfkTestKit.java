package afktest;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.block.Action;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.plugin.java.JavaPlugin;

/** Test-only plugin for the local test server: a join menu the bot must click through and a /sell command. Never ships with the client. */
public class AfkTestKit extends JavaPlugin implements Listener {
  static final String TITLE = "Server Selector";

  @Override public void onEnable() { Bukkit.getPluginManager().registerEvents(this, this); }

  private ItemStack named(Material m, String name) { ItemStack i = new ItemStack(m); ItemMeta meta = i.getItemMeta(); meta.setDisplayName(name); meta.setLore(java.util.List.of("Click to join " + name, "Right-click for info")); i.setItemMeta(meta); return i; }

  private void open(Player p) {
    Inventory inv = Bukkit.createInventory(null, 27, TITLE);
    inv.setItem(11, named(Material.CLAY_BALL, "Creative"));
    inv.setItem(13, named(Material.COMPASS, "Survival"));
    p.openInventory(inv);
    getLogger().info("MENU-OPENED " + p.getName());
  }

  @EventHandler public void onJoin(PlayerJoinEvent e) {
    if (!e.getPlayer().getName().startsWith("Menu")) return; // only bots named Menu* get the menu, other tests stay untouched
    Bukkit.getScheduler().runTaskLater(this, () -> open(e.getPlayer()), 30L);
  }

  /** Right-clicking the compass opens the selector, like a real server's compass menu. */
  @EventHandler public void onUse(PlayerInteractEvent e) {
    if (!e.getPlayer().getName().startsWith("Menu")) return;
    if (e.getAction() != Action.RIGHT_CLICK_AIR && e.getAction() != Action.RIGHT_CLICK_BLOCK) return;
    if (e.getItem() == null || e.getItem().getType() != Material.COMPASS) return;
    open(e.getPlayer());
  }

  @EventHandler public void onClick(InventoryClickEvent e) {
    if (!TITLE.equals(e.getView().getTitle())) return;
    e.setCancelled(true);
    ItemStack it = e.getCurrentItem();
    String n = it == null ? "empty" : (it.hasItemMeta() ? it.getItemMeta().getDisplayName() : it.getType().name());
    getLogger().info("MENU-CLICK " + e.getWhoClicked().getName() + " slot=" + e.getRawSlot() + " item=" + n + " click=" + e.getClick() + " hotbar=" + e.getHotbarButton());
    if (e.getRawSlot() == 13) { e.getWhoClicked().closeInventory(); getLogger().info("MENU-OK " + e.getWhoClicked().getName() + " survival"); }
  }

  @Override public boolean onCommand(CommandSender s, Command c, String l, String[] a) {
    if (!(s instanceof Player p)) return false;
    if (c.getName().equals("menu")) { open(p); return true; }
    int sold = 0;
    for (ItemStack it : p.getInventory().getContents()) if (it != null && it.getType() == Material.COBBLESTONE) { sold += it.getAmount(); it.setAmount(0); }
    getLogger().info("SELL " + p.getName() + " sold=" + sold);
    p.sendMessage("Sold " + sold + " items");
    return true;
  }
}
