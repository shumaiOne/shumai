import { BrandIdentity, useBranding } from './branding'
import { useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { ReactNode } from 'react'
import { m } from '@/ui/paraglide/messages.js'

export function AuthLayout({ children }: { children: ReactNode }) {
  const { signInImageUrl, logoUrl, hasCustomName } = useBranding()
  const [failed, setFailed] = useState<string>()
  const showImage = signInImageUrl && failed !== signInImageUrl
  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4 md:p-8 bg-muted font-sans overflow-hidden relative">
      {/* Main Glassmorphic Split-Pane Card */}
      <div className="relative max-w-4xl w-full flex flex-col md:flex-row rounded-3xl border border-border shadow-2xl bg-card overflow-hidden min-h-[580px] z-10 transition-all duration-300 hover:shadow-primary/5">
        {showImage ? (
          <div className="relative hidden md:block md:w-1/2">
            <img
              alt=""
              src={signInImageUrl}
              onError={() => setFailed(signInImageUrl)}
              className="absolute inset-0 size-full object-cover"
            />
          </div>
        ) : (
          <div className="hidden md:flex flex-col w-1/2 bg-primary/5 p-8 md:p-12 justify-between border-r border-border">
            <BrandIdentity />
            {/* Marketing Copy / Feature Points */}
            <div className="relative my-8 md:my-0 space-y-6">
              <h2 className="text-3xl font-extrabold tracking-tight leading-tight text-foreground">
                {m.auth_tagline()}
              </h2>
              <p className="text-muted-foreground text-sm leading-relaxed max-w-sm">
                {m.auth_description()}
              </p>

              <ul className="space-y-3.5 pt-4">
                {[m.auth_feature_uploads(), m.auth_feature_metadata(), m.auth_feature_teams()].map(
                  (text, i) => (
                    <li
                      key={i}
                      className="flex items-center gap-3 text-sm text-muted-foreground font-medium"
                    >
                      <CheckCircle2 className="w-5 h-5 text-primary flex-shrink-0" />
                      <span>{text}</span>
                    </li>
                  ),
                )}
              </ul>
            </div>

            {!logoUrl && !hasCustomName && (
              <div className="relative pt-4 border-t border-border">
                <a
                  href="https://shumai.discourse.group/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-muted-foreground hover:text-foreground font-medium transition-colors hover:underline inline-flex items-center gap-1"
                >
                  {m.auth_community_cta()}
                </a>
              </div>
            )}
          </div>
        )}

        {/* Right Pane (Form Container) */}
        <div className="w-full md:w-1/2 p-8 md:p-12 flex flex-col justify-center">
          {(showImage || logoUrl || hasCustomName) && (
            <BrandIdentity className={showImage ? 'mb-6' : 'mb-6 md:hidden'} />
          )}
          {children}
        </div>
      </div>
    </div>
  )
}
