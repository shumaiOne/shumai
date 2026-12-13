import type { MetadataField } from '@shumai/db'
import type { FieldInfo } from '@shumai/dtos'

export function toFieldInfo(f: MetadataField, visible = false): FieldInfo {
  return {
    id: f.key,
    // Legacy fields can lack configuration. Display their key as plain text.
    config: f.config ?? { name: f.key, type: 'text' },
    scope: f.scope ?? '',
    readOnly: f.readOnly,
    visible,
    description: f.description,
  }
}
