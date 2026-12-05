// Keep side-effect stylesheet imports valid in a strict, separately checked client.
declare module '*.css';
declare module '*.glb?url' { const url: string; export default url; }
