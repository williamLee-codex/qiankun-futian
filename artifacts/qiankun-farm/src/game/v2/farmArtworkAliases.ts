// Keep game identifiers and source artwork unchanged; only translate static filenames for hosting.
export const farmArtworkAliases: Readonly<Record<string, string | undefined>> = Object.freeze({
  "images/farm/characters/乾坤麒麟.png": "images/farm/characters/qilin.png",
  "images/farm/characters/噬時諦聽.png": "images/farm/characters/diting.png",
  "images/farm/characters/尋星犬.png": "images/farm/characters/star-hound.png",
  "images/farm/characters/辟邪狻猊.png": "images/farm/characters/suanni.png",
  "images/farm/characters/農夫-女.png": "images/farm/characters/farmer-female.png",
  "images/farm/characters/農夫-男.png": "images/farm/characters/farmer-male.png",
  "images/farm/four-approved/乾坤麒麟-description.webp": "images/farm/four-approved/qilin-description.webp",
  "images/farm/four-approved/乾坤麒麟.webp": "images/farm/four-approved/qilin.webp",
  "images/farm/four-approved/噬時諦聽-description.webp": "images/farm/four-approved/diting-description.webp",
  "images/farm/four-approved/噬時諦聽.webp": "images/farm/four-approved/diting.webp",
  "images/farm/four-approved/尋星犬-description.webp": "images/farm/four-approved/star-hound-description.webp",
  "images/farm/four-approved/尋星犬.webp": "images/farm/four-approved/star-hound.webp",
  "images/farm/four-approved/幽熒種子.png": "images/farm/four-approved/seed-youying.png",
  "images/farm/four-approved/曜紫種子.png": "images/farm/four-approved/seed-yaozi.png",
  "images/farm/four-approved/曜金種子.png": "images/farm/four-approved/seed-yaojin.png",
  "images/farm/four-approved/朱砂種子.png": "images/farm/four-approved/seed-zhusha.png",
  "images/farm/four-approved/混沌種子.png": "images/farm/four-approved/seed-hundun.png",
  "images/farm/four-approved/翡翠種子.png": "images/farm/four-approved/seed-feicui.png",
  "images/farm/four-approved/辟邪狻猊-description.webp": "images/farm/four-approved/suanni-description.webp",
  "images/farm/four-approved/辟邪狻猊.webp": "images/farm/four-approved/suanni.webp",
  "images/farm/items/九霄玉髓.png": "images/farm/items/jade-marrow.png",
  "images/farm/items/蘊靈砂.png": "images/farm/items/spirit-sand.png",
  "images/farm/pet-descriptions/乾坤麒麟-說明.png": "images/farm/pet-descriptions/qilin-description.png",
  "images/farm/pet-descriptions/噬時諦聽-說明.png": "images/farm/pet-descriptions/diting-description.png",
  "images/farm/pet-descriptions/尋星犬-說明.png": "images/farm/pet-descriptions/star-hound-description.png",
  "images/farm/pet-descriptions/辟邪狻猊-說明.png": "images/farm/pet-descriptions/suanni-description.png"
});

export function farmArtworkPath(relativePath: string): string {
  return Object.prototype.hasOwnProperty.call(farmArtworkAliases, relativePath)
    ? farmArtworkAliases[relativePath] ?? relativePath
    : relativePath;
}

export function farmArtworkUrl(relativePath: string, base = import.meta.env.BASE_URL ?? "/"): string {
  return base + farmArtworkPath(relativePath);
}
