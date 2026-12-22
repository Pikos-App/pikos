import { downloadResponse } from "../../src/edge/download";

export function onRequest(context: { params: { installer: string } }): Response {
  return downloadResponse(context.params.installer);
}
