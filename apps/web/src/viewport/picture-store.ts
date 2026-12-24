// The picture that is laid over the view, to compare the part with a photo or a drawing. It is not part of the model and is not saved.
import { createStore } from 'zustand/vanilla';

export const pictureStore = createStore<{ readonly picture: { readonly url: string; readonly name: string } | null; readonly shows: number }>()(() => ({ picture: null, shows: 50 }));

export const showPicture = (url: string, name: string): void => pictureStore.setState({ picture: { url, name }, shows: 50 });
export const hidePicture = (): void => pictureStore.setState({ picture: null });
export const setShows = (shows: number): void => pictureStore.setState({ shows });
