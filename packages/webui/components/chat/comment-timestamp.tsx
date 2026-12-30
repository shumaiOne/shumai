import { differenceInDays, differenceInMinutes, differenceInMonths } from 'date-fns'
import { useEffect, useState } from 'react'
import { m } from '@/ui/paraglide/messages.js'
import { getLocale } from '@/ui/paraglide/runtime.js'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'

function formatCommentAge(created: Date, now: number) {
  const minutes = differenceInMinutes(now, created)
  if (minutes < 1) return m.comment_age_now()
  if (minutes < 60) return m.comment_age_minutes({ count: minutes })

  const days = differenceInDays(now, created)
  if (days < 1) return m.comment_age_hours({ count: Math.floor(minutes / 60) })

  const months = differenceInMonths(now, created)
  if (months < 1) return m.comment_age_days({ count: days })
  if (months < 12) return m.comment_age_months({ count: months })
  return m.comment_age_years({ count: Math.floor(months / 12) })
}

export function CommentTimestamp({ createdAt }: { createdAt: string }) {
  const created = new Date(createdAt)
  const [now, setNow] = useState(Date.now)
  const elapsed = now - created.getTime()

  useEffect(() => {
    if (!Number.isFinite(elapsed)) return
    const interval = elapsed < 3_600_000 ? 60_000 : 3_600_000
    const timer = setTimeout(() => setNow(Date.now()), interval - (elapsed % interval))
    return () => clearTimeout(timer)
  }, [elapsed])

  if (!Number.isFinite(elapsed)) return null

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <time
            dateTime={createdAt}
            tabIndex={0}
            className="whitespace-nowrap text-xs text-muted-foreground"
          >
            {formatCommentAge(created, now)}
          </time>
        </TooltipTrigger>
        <TooltipContent>
          {created.toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
