/* Unused — kept only so nothing wires the wrong file back in.
 *
 * Electron evaluates preload scripts as CommonJS. A preload script that uses
 * `import` throws "Cannot use import statement outside a module", the bridge is
 * never exposed, and the app silently drops to its static-preview data path.
 * The real bridge lives in preload.cjs (see main.mjs's webPreferences.preload).
 * Reproduced and confirmed in scratch/test-boot.cjs.
 */
