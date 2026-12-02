import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mockUrl = pathToFileURL(path.resolve(__dirname, 'wx-server-sdk', 'index.cjs')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'wx-server-sdk') {
      return {
        shortCircuit: true,
        url: mockUrl
      };
    }
    return nextResolve(specifier, context);
  }
});
