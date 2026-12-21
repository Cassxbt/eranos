import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The public build is read-only. `VITE_SIGNING=on` compiles in the wallet path for local signing runs;
// without it the constant folds to false and the signer code is never emitted.
// `VITE_DEPLOYMENT=rehearsal` pins a signing build to the rehearsal instance of the same code. The pin is
// compiled in, so no build can be pointed at another contract at runtime.
const rehearsal = process.env.VITE_DEPLOYMENT === 'rehearsal'
if (rehearsal && process.env.VITE_SIGNING !== 'on') throw new Error('The rehearsal instance is only built into a signing build.')

export default defineConfig({
  plugins: [react()],
  define: { __SIGNING__: JSON.stringify(process.env.VITE_SIGNING === 'on'), __REHEARSAL__: JSON.stringify(rehearsal) },
  resolve: {
    alias: rehearsal ? [{ find: /^\.\/deployment\.json$/, replacement: fileURLToPath(new URL('./src/deployment-rehearsal.json', import.meta.url)) }] : [],
  },
})
