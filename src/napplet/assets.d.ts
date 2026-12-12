// The inline artwork and the hashes of the external soundtrack.
declare module 'virtual:hof-napplet-assets' {
  const manifest: {
    embedded: string;
    external: Record<string, { sha256: string; mime: string }>;
  };
  export default manifest;
}
