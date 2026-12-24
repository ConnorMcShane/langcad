import { useStore } from 'zustand';
import { Icon } from '../ui/Icon';
import { hidePicture, pictureStore, setShows } from './picture-store';

/** A photo or drawing over the view. The mouse goes through it, so the part can be turned until the two agree. */
export function PictureOverlay() {
  const { picture, shows } = useStore(pictureStore);
  if (!picture) return null;
  return (
    <>
      <img className="picture-overlay" src={picture.url} alt={`${picture.name}, over the view`} style={{ opacity: shows / 100 }} draggable={false} data-testid="picture-overlay" />
      <div className="picture-card" role="group" aria-label="Compare with the picture" data-testid="picture-card">
        <span>Part</span>
        <input type="range" min={0} max={100} value={shows} aria-label="How much of the picture shows" onChange={(e) => setShows(Number(e.target.value))} />
        <span>Picture</span>
        <button type="button" className="icon-only" aria-label="Stop comparing" onClick={hidePicture}>
          <Icon name="close" size={14} />
        </button>
      </div>
    </>
  );
}
