import axios from 'axios';

const http = axios.create({
  baseURL: `http://localhost:${process.env.PORT ?? 3004}`,
  validateStatus: () => true,
});

describe('running service', () => {
  it.each(['/health', '/health/ready', '/openapi.json'])('GET %s answers 200', async (path) => {
    expect((await http.get(path)).status).toBe(200);
  });

  it('refuses an erasure call with no internal key', async () => {
    const path = '/internal/account/0190a000-0000-7000-8000-00000000000a/data';
    expect((await http.delete(path)).status).toBe(401);
  });
});
