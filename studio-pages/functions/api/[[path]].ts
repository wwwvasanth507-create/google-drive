import { handleStudioApi, type StudioEnv } from '../../src/index';

export const onRequest: PagesFunction<StudioEnv> = async (context) => {
  const res = await handleStudioApi(context.request, context.env);
  if (res) return res;
  return new Response('Not found', { status: 404 });
};
