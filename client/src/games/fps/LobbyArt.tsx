import { fpsMap, FPS_MAP_IDS, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { TEAM_NAME } from "./characterModel";
import { characterThumbnail, mapThumbnail, useThumbnail, weaponThumbnail } from "./thumbnails";

export function MapImage({ id, className }: { id: FpsMapId; className?: string }) {
  const url = useThumbnail(() => mapThumbnail(id), `map:${id}`);
  return url ? <img className={className} src={url} alt={`Vista aérea de ${fpsMap(id).name}`} draggable={false} /> : <span className={`${className ?? ""} fps-thumb-loading`} aria-hidden="true" />;
}

export function WeaponImage({ id, className }: { id: FpsWeaponId; className?: string }) {
  const url = useThumbnail(() => weaponThumbnail(id), `weapon:${id}`);
  return url ? <img className={className} src={url} alt={FPS_WEAPONS[id].name} draggable={false} /> : <span className={`${className ?? ""} fps-thumb-loading`} aria-hidden="true" />;
}

export function CharacterImage({ team, className }: { team: FpsTeam; className?: string }) {
  const url = useThumbnail(() => characterThumbnail(team), `character:${team}`);
  return url ? <img className={className} src={url} alt={TEAM_NAME[team]} draggable={false} /> : <span className={`${className ?? ""} fps-thumb-loading`} aria-hidden="true" />;
}

/** Vitrine do lobby: o CT de um lado, a vista aérea do mapa escolhido no meio e o TR do outro. */
export function MapShowcase({ id }: { id: FpsMapId }) {
  const map = fpsMap(id);
  return <div className="fps-showcase">
    <figure className="fps-showcase-side ct"><CharacterImage team="ct" /><figcaption>CT</figcaption></figure>
    <div className="fps-map-preview">
      <MapImage id={id} />
      <span>{map.name.toUpperCase()} / {String(FPS_MAP_IDS.indexOf(id) + 1).padStart(2, "0")}</span>
    </div>
    <figure className="fps-showcase-side tr"><CharacterImage team="tr" /><figcaption>TR</figcaption></figure>
  </div>;
}
