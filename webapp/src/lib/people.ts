/** Colours of people: you are amber, whoever trains with you is blue — people have no
 *  colours of their own (rule 8 of «Табло»). `ghost` is the unlit «8» behind their digits,
 *  `dim` their digits while they wait for their turn. */
export interface PersonTone {
  color: string
  ghost: string
  dim: string
  onColor: string  // text on a fill of that colour
}

export const ME_TONE: PersonTone = { color: '#FFB23F', ghost: '#2B2418', dim: '#A87A33', onColor: '#111214' }
export const OTHER_TONE: PersonTone = { color: '#4FD1FF', ghost: '#12262E', dim: '#3B97B8', onColor: '#0A1A20' }

export const toneOf = (isMe: boolean): PersonTone => (isMe ? ME_TONE : OTHER_TONE)
