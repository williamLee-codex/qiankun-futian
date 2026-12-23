import { type ReactNode } from "react";
import { tiangongScene, tiangongSceneArt, type TiangongSceneCode } from "./tiangongScenes";
import { useTiangongLayout } from "./useTiangongLayout";
import "./tiangongScene.css";

export { useTiangongLayout } from "./useTiangongLayout";

/**
 * A scene painting with the functional surface laid over it. The painting keeps
 * its own aspect ratio and is never cropped; the surface scrolls inside the
 * remaining space instead of pushing the page wider than the viewport.
 */
export function TiangongSceneBackdrop({ scene, className, children }: {
  scene: TiangongSceneCode;
  className?: string;
  children?: ReactNode;
}) {
  const layout = useTiangongLayout();
  const art = tiangongSceneArt(scene, layout, import.meta.env.BASE_URL ?? "/");
  const painting = tiangongScene(scene);
  return (
    <div className={className ? `tiangong-scene ${className}` : "tiangong-scene"}
      data-scene={scene} data-layout={layout} data-scene-label={painting.label}>
      <img className="tiangong-scene__art" src={art.src} width={art.width} height={art.height}
        alt="" aria-hidden="true" decoding="async" draggable={false} />
      {children && <div className="tiangong-scene__surface">{children}</div>}
    </div>
  );
}
