import { z } from 'zod'
import { containsUnsafeText } from './log-text.js'

export const agentSnapshotSchema = z.object({
  agentId: z.string(),
  name: z.string(),
  timestamp: z.number(),
  version: z.string(),
  sessions: z.array(z.unknown()).default([]),
  cronJobs: z.array(z.unknown()).default([]),
  metrics: z.object({
    cpuPercent: z.number(),
    memUsedBytes: z.number(),
    memTotalBytes: z.number(),
    uptimeSeconds: z.number(),
  }),
  memoryFiles: z.object({
    memory: z.string().optional(),
    current: z.string().optional(),
    today: z.string().optional(),
    yesterday: z.string().optional(),
  }).default({}),
  containers: z.array(z.unknown()).default([]),
})

/**
 * Bounds of the three client-claimed identity fields of an `auth` message
 * (docs/AGENT-PROTOCOL.md). They are stored, shown in the UI and written to the
 * server log, so the rule keeps out every character that could forge a log
 * line or hide text in a terminal (see log-text.ts): the Cc and Cf general
 * categories, which cover the C0 controls, DEL, the C1 controls, the bidi
 * controls and the zero-width marks, plus the two line separators.
 */
const ID_MAX_LENGTH = 128
const VERSION_MAX_LENGTH = 64

/** No control, format or line-separator character. */
function isPlainText(value: string): boolean {
  return !containsUnsafeText(value)
}

/** Plain text with no whitespace either, for fields that name one thing. */
function isPlainSingleWord(value: string): boolean {
  return isPlainText(value) && !/\s/.test(value)
}

export const wsAuthMessageSchema = z.object({
  type: z.literal('auth'),
  token: z.string().min(1),
  agentId: z.string().min(1).max(ID_MAX_LENGTH).refine(isPlainSingleWord, 'must not contain whitespace, control or format characters'),
  name: z.string().min(1).max(ID_MAX_LENGTH).refine(isPlainText, 'must not contain control or format characters'),
  version: z.string().min(1).max(VERSION_MAX_LENGTH).refine(isPlainSingleWord, 'must not contain whitespace, control or format characters'),
  gatewayUrl: z.string().optional(),
  gatewayToken: z.string().optional(),
})

export const wsSnapshotMessageSchema = z.object({
  type: z.literal('snapshot'),
  data: agentSnapshotSchema,
})

export const wsPingMessageSchema = z.object({
  type: z.literal('ping'),
})

export const wsMessageSchema = z.discriminatedUnion('type', [
  wsAuthMessageSchema,
  wsSnapshotMessageSchema,
  wsPingMessageSchema,
])

export type ValidatedSnapshot = z.infer<typeof agentSnapshotSchema>
export type ValidatedWsMessage = z.infer<typeof wsMessageSchema>
