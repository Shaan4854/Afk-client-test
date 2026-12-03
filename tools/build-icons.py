import os,json,re,sys
from PIL import Image
D=json.load(open('/tmp/items.json'));items=D['items']
V='/tmp/vl'
files=[]
for r,d,f in os.walk(V):
    if '/.git' in r: continue
    if '/textures' not in r: continue
    for x in f:
        if not x.endswith('.png'): continue
        p=os.path.join(r,x)
        try: im=Image.open(p)
        except: continue
        if im.size!=(16,16): continue
        files.append((x[:-4],p))
BAD=re.compile(r'overlay|trim|particle|_inv_|hbarmor|hudbars|_anim|mask|crack|destroy|_hand|_preview|projectile|\bgui\b|button|slot|banner|bed_|boat_|cart')
tok=lambda s:[t for t in re.split(r'[_\W]+',s) if t]
idx=[]
for b,p in files:
    if BAD.search(b): continue
    idx.append((b,set(tok(b)),p))
SIDE=re.compile(r'(^|_)(top|side|bottom|front|back|left|right|inside|outside|on|off|lit|stage\d|\d+)(_|$)')
mat={'wooden':'wood','stone':'stone','iron':'steel','golden':'gold','diamond':'diamond','netherite':'netherite'}
armat={'chainmail':'chain','golden':'gold','iron':'iron','diamond':'diamond','leather':'leather','netherite':'netherite'}
OV={'cobblestone':'default_cobble','mossy_cobblestone':'default_mossycobble','oak_planks':'default_wood','spruce_planks':'mcl_core_planks_spruce','birch_planks':'mcl_core_planks_birch','jungle_planks':'default_junglewood','acacia_planks':'default_acacia_wood','dark_oak_planks':'mcl_core_planks_big_oak','cherry_planks':'mcl_cherry_blossom_planks','mangrove_planks':'mcl_mangrove_planks','oak_log':'default_tree','spruce_log':'mcl_core_log_spruce','birch_log':'mcl_core_log_birch','jungle_log':'default_jungletree','acacia_log':'default_acacia_tree','dark_oak_log':'mcl_core_log_big_oak','cherry_log':'mcl_cherry_blossom_log','mangrove_log':'mcl_mangrove_log','oak_leaves':'default_leaves','spruce_leaves':'mcl_core_leaves_spruce','birch_leaves':'mcl_core_leaves_birch','jungle_leaves':'default_jungleleaves','acacia_leaves':'default_acacia_leaves','dark_oak_leaves':'mcl_core_leaves_big_oak','oak_sapling':'default_sapling','spruce_sapling':'mcl_core_sapling_spruce','birch_sapling':'mcl_core_sapling_birch','jungle_sapling':'default_junglesapling','acacia_sapling':'default_acacia_sapling','dark_oak_sapling':'mcl_core_sapling_big_oak','grass_block':'mcl_core_grass_block_top','sandstone':'mcl_core_sandstone_normal','red_sandstone':'mcl_core_red_sandstone_normal','chiseled_sandstone':'mcl_core_sandstone_carved','cut_sandstone':'mcl_core_sandstone_smooth','iron_block':'default_steel_block','gold_block':'default_gold_block','torch':'default_torch_on_floor','soul_torch':'soul_torch_on_floor','sugar_cane':'mcl_core_reeds','sugar':'mcl_core_sugar','stone_bricks':'default_stone_brick','mossy_stone_bricks':'mcl_core_stonebrick_mossy','cracked_stone_bricks':'mcl_core_stonebrick_cracked','chiseled_stone_bricks':'mcl_core_stonebrick_carved','quartz_block':'mcl_nether_quartz_block_side','chiseled_quartz_block':'mcl_nether_quartz_chiseled_side','quartz_pillar':'mcl_nether_quartz_pillar_side','nether_bricks':'mcl_nether_nether_brick','red_nether_bricks':'mcl_nether_red_nether_brick','terracotta':'hardened_clay','prismarine_bricks':'mcl_ocean_prismarine_bricks','dark_prismarine':'mcl_ocean_prismarine_dark','quartz':'mcl_nether_quartz','nether_quartz_ore':'mcl_nether_quartz_ore','short_grass':'mcl_flowers_tallgrass','seagrass':'mcl_ocean_seagrass_item','cobbled_deepslate':'mcl_cobbled_deepslate','smooth_stone':'default_stone','stone':'default_stone','dirt':'default_dirt','sand':'default_sand','gravel':'default_gravel','glass':'default_glass','obsidian':'default_obsidian','bedrock':'default_bedrock'}
for c,v in {'white':'white','orange':'orange','magenta':'magenta','light_blue':'light_blue','yellow':'yellow','lime':'lime','pink':'pink','gray':'dark_grey','light_gray':'grey','cyan':'cyan','purple':'violet','blue':'blue','brown':'brown','green':'dark_green','red':'red','black':'black'}.items():
    OV[c+'_wool']='wool_'+v; OV[c+'_terracotta']='hardened_clay_stained_'+{'gray':'grey','light_gray':'silver'}.get(c,c)
OV.update({'iron_ingot':'default_steel_ingot','lapis_lazuli':'mcl_core_lapis','totem_of_undying':'mcl_totems_totem','elytra':'mcl_armor_elytra','compass':'mcl_compass_compass_00','clock':'mcl_clock_clock_00','map':'mcl_maps_map_empty','filled_map':'mcl_maps_map_filled','slime_ball':'mcl_mobitems_slimeball','hopper':'mcl_hoppers_item','crafting_table':'crafting_workbench_front','trident':'vl_tridents_inv','firework_rocket':'vl_fireworks_rocket','name_tag':'mobs_nametag','golden_carrot':'farming_carrot_gold','oak_door':'doors_item_wood','iron_door':'doors_item_steel','ancient_debris':'mcl_nether_ancient_debris_side','farmland':'mcl_farming_farmland_dry','snow_block':'default_snow','cactus':'mcl_core_cactus_side','hay_block':'mcl_farming_hayblock_side','anvil':'mcl_anvils_anvil_side','magma_block':'mcl_nether_magma','sea_lantern':'mcl_ocean_sea_lantern','glass_pane':'default_glass'})
for c in 'black blue brown cyan gray green light_blue lime magenta orange pink purple red white yellow'.split(): OV[c+'_stained_glass']='mcl_core_glass_'+c
BASEW=re.compile(r'^(.*?)_(stairs|slab|wall|fence|fence_gate|button|pressure_plate)$')
def find(n):
    n=re.sub(r'^waxed_','',n)
    mb=BASEW.match(n)
    if mb and n not in OV:
        b=mb[1]; 
        for cand in (b+'_planks',b+'s',b,b+'_block',b+'_bricks'):
            if cand in OV or cand in D['items']: n=cand;break
    if n in OV:
        for x,p in files:
            if x==OV[n]: return p
    m=re.match(r'(wooden|stone|iron|golden|diamond|netherite)_(sword|pickaxe|axe|shovel|hoe)$',n)
    if m:
        k={'pickaxe':'pick'}.get(m[2],m[2]);mm=mat[m[1]]
        c=[p for b,t,p in idx if b==('farming_tool_%s%s'%(mm,k) if k=='hoe' else 'default_tool_%s%s'%(mm,k))]
        if c:return c[0]
    m=re.match(r'(chainmail|golden|iron|diamond|leather|netherite)_(helmet|chestplate|leggings|boots)$',n)
    if m:
        for x,p in files:
            if x=='mcl_armor_%s_%s'%(m[2],armat[m[1]]):return p
    T=set(tok(n))
    best=None
    for b,F,p in idx:
        if not T<=F: continue
        extra=F-T
        if SIDE.search(b) and not SIDE.search(n): 
            sc=(len(extra)+3,len(p))
        else: sc=(len(extra),len(p))
        if len(extra)>2 and sc[0]<3: continue
        if best is None or sc<best[0]: best=(sc,p)
    # exact stripped stem
    if best and best[0][0]<=2: return best[1]
    return None
res={};miss=[]
NOPE={'arrow','spectral_arrow','tipped_arrow'}
for n in items:
    p=None if (n in NOPE or re.search(r'_(helmet|chestplate|leggings|boots)$',n) or n=='elytra') else find(n)
    if p: res[n]=p
    else: miss.append(n)
print(len(items),len(res),len(miss))
json.dump({'res':res,'miss':miss},open('/tmp/ic/map.json','w'))
print(' '.join(miss[:300]))

# atlas
names=sorted(res); paths=sorted(set(res.values())); pi={p:i for i,p in enumerate(paths)}
cols=32; rows=(len(paths)+cols-1)//cols
A=Image.new('RGBA',(cols*16,rows*16),(0,0,0,0))
cube={}
for p,i in pi.items():
    im=Image.open(p).convert('RGBA'); A.paste(im,((i%cols)*16,(i//cols)*16))
    cube[p]= all(a>=250 for a in im.getchannel('A').getdata())
man={n:[pi[res[n]],1 if cube[res[n]] else 0] for n in names}
# top textures for cubes
def sib(p,suf):
    q=p[:-4]+suf+'.png'
    return pi.get(q)
os.makedirs('/tmp/afk/public',exist_ok=True)
A.save('/tmp/afk/public/mcicons.png',optimize=True)
json.dump({'cols':cols,'n':len(paths),'m':man},open('/tmp/afk/public/mcicons.json','w'),separators=(',',':'))
print(len(names),len(paths),os.path.getsize('/tmp/afk/public/mcicons.png'),os.path.getsize('/tmp/afk/public/mcicons.json'))
