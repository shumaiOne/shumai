import { Prisma } from '@shumai/db'

// Match the live stack order for both direct requests and links to individual versions.
// Only one symlink hop is supported by the public asset reader.
export function hiddenVersionEntries(
  scope: { assetId: string; listChildren: boolean } | { parentId: string },
) {
  const entries =
    'parentId' in scope
      ? Prisma.sql`entry.parent_id = ${scope.parentId} AND entry.type = 'symlink'`
      : Prisma.sql`entry.id = ${scope.assetId}`

  return Prisma.sql`
    SELECT entry.id FROM assets entry
    JOIN assets target ON target.id = CASE WHEN entry.type = 'symlink' THEN entry.target_id ELSE entry.id END
    LEFT JOIN assets stack ON stack.id = target.parent_id AND stack.type = 'version_stack'
    WHERE ${entries} AND (
      target.is_deleted OR target.type = 'symlink'
      OR (${'listChildren' in scope && scope.listChildren} AND target.type = 'version_stack')
      OR (stack.id IS NOT NULL AND target.id IS DISTINCT FROM (
        SELECT v.id FROM assets v
        WHERE v.parent_id = stack.id AND NOT v.is_deleted
        ORDER BY v.sort_index, v.id LIMIT 1
      ))
    )
  `
}
