import { z } from 'zod'

export const OrionIntent = z.union([
  z.object({ type: z.literal('open_app'), appName: z.string().min(1) }),
  z.object({ type: z.literal('open_url'), url: z.string().url() }),
  z.object({
    type: z.literal('create_file'),
    filename: z.string().min(1),
    directory: z.string().optional(),
  }),
  z.object({
    type: z.literal('create_folder'),
    folderName: z.string().min(1),
    directory: z.string().optional(),
  }),
  z.object({ type: z.literal('open_path'), path: z.string().min(1) }),
  // System control: typing and hotkeys
  z.object({ type: z.literal('type_text'), text: z.string().min(1) }),
  z.object({ type: z.literal('key_combo'), keys: z.array(z.string().min(1)).min(1) }),
  // Mouse actions
  z.object({ type: z.literal('mouse_move'), x: z.number().int(), y: z.number().int() }),
  z.object({
    type: z.literal('mouse_click'),
    button: z.enum(['left', 'right', 'middle']),
    double: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('mouse_scroll'),
    x: z.number().int().optional(),
    y: z.number().int().optional(),
  }),
])

export type OrionIntent = z.infer<typeof OrionIntent>

export const OrionResponse = z.object({
  intent: OrionIntent,
  confidence: z.number().min(0).max(1),
  reason: z.string().optional(),
  needsConfirmation: z.boolean().optional(),
})

export type OrionResponse = z.infer<typeof OrionResponse>
