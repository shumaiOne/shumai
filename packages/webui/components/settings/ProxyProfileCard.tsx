import type { ProxyProfile } from '@shumai/dtos'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/ui/card'
import { m } from '@/ui/paraglide/messages.js'

export function ProxyProfileCard({
  profile,
  onChange,
}: {
  profile: ProxyProfile
  onChange: (profile: ProxyProfile) => void
}) {
  const options = [
    ['compact', m.proxy_compact()],
    ['balanced', m.proxy_balanced()],
    ['high', m.proxy_high()],
  ] as const
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={3} id="proxy-quality-title">
          {m.proxy_quality()}
        </CardTitle>
        <CardDescription id="proxy-quality-description">
          {m.proxy_quality_description()}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div
          role="radiogroup"
          aria-labelledby="proxy-quality-title"
          aria-describedby="proxy-quality-description"
          className="grid grid-cols-3 gap-2"
        >
          {options.map(([value, label]) => (
            <label key={value} className="relative cursor-pointer">
              <input
                type="radio"
                name="proxy-quality"
                className="peer sr-only"
                value={value}
                checked={profile.quality === value}
                onChange={() => onChange({ quality: value })}
              />
              <span className="flex h-full items-center justify-center rounded-md border border-border px-1 py-2 text-center text-sm hover:bg-muted peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-ring forced-colors:peer-checked:underline">
                {label}
              </span>
            </label>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
