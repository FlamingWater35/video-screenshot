/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEMO_ENGINE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
