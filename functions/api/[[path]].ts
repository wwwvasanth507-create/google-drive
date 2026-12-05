import { handleApiRequest } from '../../src/worker/driveProxy';

export const onRequest: PagesFunction = async (context) => {
  const response = await handleApiRequest(context.request);
  if (response) {
    return response;
  }
  return new Response('Not found', { status: 404 });
};
