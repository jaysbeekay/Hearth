/** The picture at the top of a Warranty's or an Item's page: its newest photo, served from its Document route. */
export function RecordPhoto({ src, alt }: { src: string; alt: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className="max-h-80 w-full rounded-lg border border-border object-contain" />
  );
}
