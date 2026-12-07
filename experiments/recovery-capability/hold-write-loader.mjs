export async function resolve(specifier,context,nextResolve){
  if(specifier==='node:fs/promises' && context.parentURL?.endsWith('/scripts/recovery.ts'))
    return {url:new URL('./hold-write-wrapper.mjs',import.meta.url).href,shortCircuit:true};
  return nextResolve(specifier,context);
}
