import { handleApiRequest, type MediaEnv } from '../../src/worker/mediaEdge';

export const onRequest: PagesFunction<MediaEnv> = async (context) => {
  const response = await handleApiRequest(context.request, context.env);
  if (response) {
    return response;
  }
  return new Response('Not found', { status: 404 });
};
