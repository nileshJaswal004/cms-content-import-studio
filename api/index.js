import { createStudioApp } from '../src/server.js';

const { handleRequest } = createStudioApp();

export default function handler(req, res) {
  return handleRequest(req, res);
}
