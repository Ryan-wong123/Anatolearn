// Which stored file should a viewer load for a model? The compressed delivery copy when there is one the viewer can decode,
// otherwise the original. If the copy fails to load for any reason the original is tried next, so an optimisation problem never
// stops anyone viewing a model. Downloads never use this: they always return the original.
export const DELIVERY_FORMAT = 'glb-meshopt';

export interface ModelSourceFields {
  file_path: string;
  delivery_path?: string | null;
  delivery_format?: string | null;
}

export function modelSources(model: ModelSourceFields): string[] {
  const usable = model.delivery_path && model.delivery_format === DELIVERY_FORMAT && /\.glb$/i.test(model.delivery_path);
  return usable ? [model.delivery_path as string, model.file_path] : [model.file_path];
}

// Tries each source in order; resolves with the first that loads, rejects with the last error when none do.
export async function loadFirstAvailable<T>(sources: string[], attempt: (path: string) => Promise<T>): Promise<T> {
  let lastError: unknown = new Error('No model file to load');
  for (const source of sources) {
    try { return await attempt(source); } catch (error) { lastError = error; }
  }
  throw lastError;
}
