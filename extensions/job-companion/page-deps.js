// Runs a page-injected function's declared self-contained `pageDeps` in the
// target tab/frame, where they are missing, before executing the main function,
// and provides the local module-load bootstrap so direct Node/Vitest calls see
// the same registrations.
export function bootstrapPageDeps(deps = []) {
  for (const dep of deps) {
    if (typeof dep === 'function') dep();
    else if (dep && typeof dep.func === 'function') dep.func(...(dep.args || []));
  }
}

/** Injected: which of the named helpers ('namespace.key') this frame does not have yet. */
function listMissingPageDeps(names) {
  return names.filter((name) => {
    const [space, key] = name.split('.');
    return !globalThis[space]?.[key];
  });
}
listMissingPageDeps.isPageDep = true;

const depFunction = (dep) => (typeof dep === 'function' ? dep : dep.func);

function injectDep(scripting, target, dep) {
  return scripting.executeScript({
    target,
    func: depFunction(dep),
    ...(typeof dep === 'function' ? {} : { args: dep.args }),
  });
}

// Helpers stay in a page until it navigates, so a page read before needs only this one
// question. Without a clear answer from every frame, all of them are sent.
async function framesMissing(scripting, target, deps) {
  const names = deps.map((dep) => depFunction(dep).provides);
  if (!names.every(Boolean)) return null;
  let frames;
  try {
    frames = await scripting.executeScript({ target, func: listMissingPageDeps, args: [names] });
  } catch {
    return null;
  }
  const answered =
    Array.isArray(frames) &&
    frames.length > 0 &&
    frames.every((frame) => Number.isInteger(frame?.frameId) && Array.isArray(frame.result));
  if (!answered) return null;
  return names.map((name) => ({
    frameIds: frames.filter((frame) => frame.result.includes(name)).map((frame) => frame.frameId),
    everywhere: frames.every((frame) => frame.result.includes(name)),
  }));
}

async function injectMissingDeps(scripting, target, deps) {
  const missing = await framesMissing(scripting, target, deps);
  await Promise.all(
    deps.map((dep, index) => {
      const where = missing?.[index];
      if (!where || where.everywhere) return injectDep(scripting, target, dep);
      if (!where.frameIds.length) return undefined;
      const some = { tabId: target.tabId, frameIds: where.frameIds };
      // One of those frames may be gone by now, which fails the call for the others too.
      return injectDep(scripting, some, dep).catch(() => injectDep(scripting, target, dep));
    }),
  );
}

export async function executeScriptWithDeps(scripting, details) {
  const deps = Array.isArray(details?.func?.pageDeps) ? details.func.pageDeps : [];
  if (deps.length) await injectMissingDeps(scripting, details.target, deps);
  return scripting.executeScript(details);
}
