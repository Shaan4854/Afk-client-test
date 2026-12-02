package afktest;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.block.Action;
import org.bukkit.inventory.EquipmentSlot;
import java.util.List;
import org.bukkit.inventory.Inventory;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.plugin.java.JavaPlugin;

/** Test-only plugin for the local test server: a join menu the bot must click through and a /sell command. Never ships with the client. */
public class AfkTestKit extends JavaPlugin implements Listener {
  static final String TITLE = "Server Selector";

  @Override public void onEnable() { Bukkit.getPluginManager().registerEvents(this, this); }

  private ItemStack named(Material m, String name) { ItemStack i = new ItemStack(m); ItemMeta meta = i.getItemMeta(); meta.setDisplayName(name); i.setItemMeta(meta); return i; }

  private void open(Player p) {
    Inventory inv = Bukkit.createInventory(null, 27, TITLE);
    inv.setItem(11, named(Material.CLAY_BALL, "Creative"));
    inv.setItem(13, named(Material.COMPASS, "Survival"));
    p.openInventory(inv);
    getLogger().info("MENU-OPENED " + p.getName());
  }

  // Fake lifesteal/practice-server compass: right-click the compass in the hotbar and a menu opens.
  static final String CMP_TITLE = "Game Menu";

  private ItemStack lored(Material m, String name, String lore) { ItemStack i = named(m, name); ItemMeta meta = i.getItemMeta(); meta.setLore(List.of(lore)); i.setItemMeta(meta); return i; }

  @EventHandler public void onInteract(PlayerInteractEvent e) {
    if (!e.getPlayer().getName().startsWith("Cmp")) return;
    if (e.getHand() != EquipmentSlot.HAND) return;
    if (e.getAction() != Action.RIGHT_CLICK_AIR && e.getAction() != Action.RIGHT_CLICK_BLOCK) return;
    ItemStack held = e.getPlayer().getInventory().getItemInMainHand();
    if (held.getType() != Material.COMPASS) { getLogger().info("CMP-USE " + e.getPlayer().getName() + " held=" + held.getType()); return; }
    Inventory inv = Bukkit.createInventory(null, 27, CMP_TITLE);
    inv.setItem(10, lored(Material.GRASS_BLOCK, "Survival", "Classic survival"));
    inv.setItem(12, lored(Material.DIAMOND_SWORD, "Lifesteal", "Hardcore lifesteal SMP"));
    inv.setItem(14, lored(Material.IRON_SWORD, "Practice", "Duels"));
    inv.setItem(20, lored(Material.PAPER, "Kit", "Warrior"));
    inv.setItem(22, lored(Material.PAPER, "Kit", "Mage"));
    e.getPlayer().openInventory(inv);
    getLogger().info("CMP-OPENED " + e.getPlayer().getName());
  }

  @EventHandler public void onJoin(PlayerJoinEvent e) {
    if (e.getPlayer().getName().startsWith("Cmp")) {
      Player p = e.getPlayer();
      p.getInventory().clear();
      p.getInventory().setItem(0, new ItemStack(Material.COBBLESTONE, 8));
      p.getInventory().setItem(4, named(Material.COMPASS, "Server Compass"));
      p.getInventory().setHeldItemSlot(0);
      return;
    }
    if (!e.getPlayer().getName().startsWith("Menu")) return; // only bots named Menu* get the menu, other tests stay untouched
    Bukkit.getScheduler().runTaskLater(this, () -> open(e.getPlayer()), 30L);
  }

  @EventHandler public void onClose(InventoryCloseEvent e) {
    if (CMP_TITLE.equals(e.getView().getTitle())) getLogger().info("CMP-CLOSED " + e.getPlayer().getName());
  }

  @EventHandler public void onClick(InventoryClickEvent e) {
    if (CMP_TITLE.equals(e.getView().getTitle())) {
      e.setCancelled(true);
      ItemStack c = e.getCurrentItem();
      if (c == null || !c.hasItemMeta()) return;
      String n = c.getItemMeta().getDisplayName();
      String lore = c.getItemMeta().hasLore() ? c.getItemMeta().getLore().get(0) : "";
      getLogger().info("CMP-CLICK " + e.getWhoClicked().getName() + " slot=" + e.getRawSlot() + " item=" + n + " lore=" + lore + " type=" + e.getClick() + " hotbar=" + e.getHotbarButton());
      if (n.equals("Lifesteal")) getLogger().info("CMP-OK " + e.getWhoClicked().getName() + " lifesteal");
      if (n.equals("Kit")) getLogger().info("CMP-KIT " + e.getWhoClicked().getName() + " " + lore);
      return;
    }
    if (!TITLE.equals(e.getView().getTitle())) return;
    e.setCancelled(true);
    ItemStack it = e.getCurrentItem();
    String n = it == null ? "empty" : (it.hasItemMeta() ? it.getItemMeta().getDisplayName() : it.getType().name());
    getLogger().info("MENU-CLICK " + e.getWhoClicked().getName() + " slot=" + e.getRawSlot() + " item=" + n);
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
