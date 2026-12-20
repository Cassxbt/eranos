import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The public build is read-only. `VITE_SIGNING=on` compiles in the wallet path for local signing runs;
// without it the constant folds to false and the signer code is never emitted.
export default defineConfig({
  plugins: [react()],
  define: { __SIGNING__: JSON.stringify(process.env.VITE_SIGNING === 'on') },
})
