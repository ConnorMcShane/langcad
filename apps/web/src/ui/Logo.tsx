/** The LangCAD mark: an L-shaped part with a text cursor on it. The name beside it says what it is, so readers of the screen skip it. */
export function Logo({ size }: { readonly size: number }) {
  return <img src="/logo.svg" width={size} height={size} alt="" draggable={false} />;
}
