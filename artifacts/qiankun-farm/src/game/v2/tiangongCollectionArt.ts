/** Original, verified assets from the approved six-piece collection ZIP. */
const COLLECTION_FILES:Readonly<Record<string,string>>={
  "01":"01-amethyst-tree.png", "02":"02-nine-dragon-ding.png", "03":"03-cosmic-sacred-tree.png",
  "04":"04-realm-scroll.png", "05":"05-creation-ding.png", "06":"06-dao-wheel.png",
};
const EXISTING_ITEM_FILES:Readonly<Record<string,string>>={
  "spirit-beast-food":"pet-food.png", "protection-talisman":"farm-protection-1h.webp",
  "random-yellow-planter":"random-yellow-pot.webp", "yellow-upgrade-talisman":"yellow-upgrade.webp",
  "double-harvest-talisman":"double-harvest.webp", "instant-harvest-talisman":"instant-harvest.webp",
  "mystic-upgrade-talisman":"mystic-upgrade.webp", "spirit-sand":"spirit-sand.webp", "sky-jade":"jade-marrow.webp",
  "random-earth-planter":"random-earth-pot.png",
};
export function collectionArt(piece:string|null,base=import.meta.env.BASE_URL??"/"):string|undefined {
  const file=piece?COLLECTION_FILES[piece]:undefined;
  return file?`${base}images/farm/tiangong/collection/${file}`:undefined;
}
export function collectionPlatform(base=import.meta.env.BASE_URL??"/"):string {
  return `${base}images/farm/tiangong/collection/collection-platform.png`;
}
export function terraceProductArt(sku:string,piece:string|null,base=import.meta.env.BASE_URL??"/"):string|undefined {
  const collection=collectionArt(piece,base);
  const item=EXISTING_ITEM_FILES[sku];
  return collection??(item?`${base}images/farm/items/${item}`:undefined);
}