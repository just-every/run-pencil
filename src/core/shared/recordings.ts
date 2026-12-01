import { z } from 'zod'

export const maximumRecordingSeconds = 30
export const maximumTranscriptCharacters = 5000
export const recordingSettingsSchema = z.object({
  mode: z.enum(['audio', 'video']),
  maxSeconds: z.number().int().min(1).max(maximumRecordingSeconds),
  transcribe: z.boolean(),
}).strict()

export const defaultRecordingSettings: z.infer<typeof recordingSettingsSchema> = {
  mode: 'audio', maxSeconds: 10, transcribe: false,
}
