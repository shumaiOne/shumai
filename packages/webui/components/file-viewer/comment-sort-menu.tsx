import { Button } from '@/ui/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/ui/components/ui/dropdown-menu'
import { m } from '@/ui/paraglide/messages.js'
import type { CommentSort } from '@shumai/dtos'
import { ArrowDownUp } from 'lucide-react'

export function CommentSortMenu({
  sort,
  onChange,
}: {
  sort: CommentSort
  onChange: (sort: CommentSort) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs">
          <ArrowDownUp className="size-3.5" aria-hidden />
          <span className="sr-only">{m.sort_by()} </span>
          {sort === 'timecode' ? m.comment_sort_timecode() : m.comment_sort_date_created()}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={sort}>
          <DropdownMenuRadioItem value="created" onSelect={() => onChange('created')}>
            {m.comment_sort_date_created()}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="timecode" onSelect={() => onChange('timecode')}>
            {m.comment_sort_timecode()}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
