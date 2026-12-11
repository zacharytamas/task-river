// Direct, loopback-only MCP client. No automatic approval or redirects.
export async function bridge() {
  const token = process.env.EXECUTOR_TOKEN
  if (!token) throw Error('Set EXECUTOR_TOKEN through a local secret provider')
  const url = 'http://127.0.0.1:4789/mcp'
  let sid = '',
    id = 0
  async function rpc(method: string, params: unknown, notification = false) {
    const requestId = ++id
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
        ...(sid ? { 'Mcp-Session-Id': sid } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        ...(notification ? {} : { id: requestId }),
        method,
        params,
      }),
    })
    if (!response.ok) throw Error(`Executor ${method}: HTTP ${response.status}`)
    sid = response.headers.get('Mcp-Session-Id') ?? sid
    const raw = await response.text()
    if (notification) return
    const packets = response.headers.get('content-type')?.includes('text/event-stream')
      ? raw
          .split(/\r?\n\r?\n/)
          .map((x) =>
            x
              .split(/\r?\n/)
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trimStart())
              .join('\n'),
          )
          .filter(Boolean)
      : [raw]
    for (const packet of packets) {
      const x = JSON.parse(packet)
      if (x.id !== requestId) continue
      if (x.error) throw Error(`Executor ${method} RPC error ${x.error.code}`)
      return x.result
    }
    throw Error(`No reply to ${method}`)
  }
  await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'omnifocus-local-preview', version: '0.1' },
  })
  await rpc('notifications/initialized', {}, true)
  return async (body: string) => {
    const code = `function unpack(r){if(!r.ok||r.data?.isError)throw Error('Upstream read failed');return r.data.content?.[0]?.text?JSON.parse(r.data.content[0].text):r.data}\n${body}`
    const r = await rpc('tools/call', { name: 'execute', arguments: { code } })
    if (r?.isError || r?.structuredContent?.status !== 'completed')
      throw Error('Executor did not complete the read')
    return r.structuredContent.result
  }
}
