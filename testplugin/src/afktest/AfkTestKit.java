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
import org.bukkit.event.player.AsyncPlayerChatEvent;
import org.bukkit.inventory.meta.MapMeta;
import org.bukkit.map.MapCanvas;
import org.bukkit.map.MapRenderer;
import org.bukkit.map.MapView;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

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
    if (e.getPlayer().getName().startsWith("Cap")) { Bukkit.getScheduler().runTaskLater(this, () -> giveCaptcha(e.getPlayer()), 25L); return; }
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


  // ---- Own map captcha for bots named Cap*: a 4-digit code on a map, the human types it in chat. The code goes to the server log ("CAP-CODE") so a test can play the human. Own server only.
  private final Map<String, String> capCodes = new ConcurrentHashMap<>();
  private static final String[] FONT = {"111101101101111","010110010010111","111001111100111","111001111001111","101101111001001","111100111001111","111100111101111","111001001001001","111101111101111","111101111001111"};
  private void giveCaptcha(Player p) {
    String code = String.valueOf(1000 + new java.util.Random().nextInt(9000)); capCodes.put(p.getName(), code);
    MapView view = Bukkit.createMap(p.getWorld()); view.getRenderers().clear();
    view.addRenderer(new MapRenderer() { @Override public void render(MapView v, MapCanvas c, Player pl) {
      for (int x = 0; x < 128; x++) for (int y = 0; y < 128; y++) c.setPixelColor(x, y, new java.awt.Color(235, 235, 235));
      for (int d = 0; d < 4; d++) { String g = FONT[code.charAt(d) - '0']; for (int gy = 0; gy < 5; gy++) for (int gx = 0; gx < 3; gx++) if (g.charAt(gy * 3 + gx) == '1')
        for (int px = 0; px < 6; px++) for (int py = 0; py < 6; py++) c.setPixelColor(14 + d * 26 + gx * 6 + px, 44 + gy * 8 + py, new java.awt.Color(20, 20, 160)); }
    } });
    ItemStack map = new ItemStack(Material.FILLED_MAP); MapMeta mm = (MapMeta) map.getItemMeta(); mm.setMapView(view); map.setItemMeta(mm);
    p.getInventory().setItemInMainHand(map);
    p.sendMessage("Captcha: type the code shown on the map in chat to continue.");
    getLogger().info("CAP-CODE " + p.getName() + " " + code);
  }
  @EventHandler public void onCapChat(AsyncPlayerChatEvent e) {
    String code = capCodes.get(e.getPlayer().getName()); if (code == null) return;
    e.setCancelled(true); Player p = e.getPlayer();
    Bukkit.getScheduler().runTask(this, () -> {
      if (e.getMessage().trim().equals(code)) { capCodes.remove(p.getName()); p.getInventory().setItemInMainHand(new ItemStack(Material.AIR)); p.sendMessage("Captcha passed. Welcome!"); getLogger().info("CAP-OK " + p.getName()); }
      else { p.sendMessage("Wrong captcha, try again."); getLogger().info("CAP-BAD " + p.getName()); }
    });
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
