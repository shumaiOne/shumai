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
  const groups = [
    {
      key: 'quality',
      label: m.proxy_quality(),
      description: m.proxy_quality_description(),
      options: [
        ['compact', m.proxy_compact()],
        ['balanced', m.proxy_balanced()],
        ['high', m.proxy_high()],
      ],
    },
    {
      key: 'speed',
      label: m.proxy_speed(),
      description: m.proxy_speed_description(),
      options: [
        ['faster', m.proxy_faster()],
        ['balanced', m.proxy_balanced()],
        ['slower', m.proxy_slower()],
      ],
    },
  ] as const
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={3}>
          {m.proxy_encoding()}
        </CardTitle>
        <CardDescription>{m.proxy_encoding_description()}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((group) => (
          <fieldset
            key={group.key}
            aria-describedby={`proxy-${group.key}-description`}
            className="min-w-0"
          >
            <legend className="text-sm font-semibold">{group.label}</legend>
            <p id={`proxy-${group.key}-description`} className="text-muted-foreground mt-1 text-sm">
              {group.description}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {group.options.map(([value, label]) => (
                <label key={value} className="cursor-pointer">
                  <input
                    type="radio"
                    name={`proxy-${group.key}`}
                    className="peer sr-only"
                    value={value}
                    checked={profile[group.key] === value}
                    onChange={() => onChange({ ...profile, [group.key]: value })}
                  />
                  <span className="flex h-full items-center justify-center rounded-md border border-border px-1 py-2 text-center text-sm hover:bg-muted peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-ring forced-colors:peer-checked:underline">
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </CardContent>
    </Card>
  )
}
