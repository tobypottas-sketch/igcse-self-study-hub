// Launch an unchanged Edge handler on a dedicated runner-local port.
const serve = Deno.serve;
const port = Number(Deno.env.get('PORT'));
Deno.serve = ((handler: Deno.ServeHandler) => serve({hostname:'127.0.0.1',port},handler)) as typeof Deno.serve;
const entry = Deno.args[0];
const root = new URL('../../', import.meta.url);
await import(new URL(entry, root).href);
