// UPID parsing for PVE and PBS task identifiers.
// PVE: UPID:node:pid:pstart:starttime:type:id:user:
// PBS: UPID:node:pid:pstart:taskid:starttime:worker_type:worker_id:auth_id:
// Worker ids are systemd-escaped ("ds\x2dlocal" = "ds-local").

export interface ParsedUpid {
  node: string;
  start: number;
  type: string;
  workerId: string;
  user: string;
}

export function unescapeSystemd(value: string): string {
  return value.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function parseUpid(upid: string): ParsedUpid | undefined {
  const parts = upid.split(':');
  if (parts[0] !== 'UPID') return undefined;
  if (parts.length === 10) {
    const [, node, , , , start, type, workerId, user] = parts;
    return {
      node: node!,
      start: parseInt(start!, 16),
      type: type!,
      workerId: unescapeSystemd(workerId!),
      user: unescapeSystemd(user!),
    };
  }
  if (parts.length === 9) {
    const [, node, , , start, type, workerId, user] = parts;
    return { node: node!, start: parseInt(start!, 16), type: type!, workerId: workerId!, user: user! };
  }
  return undefined;
}
