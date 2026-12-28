import { client } from '@/ui/api/client'
import { AuthLayout } from '@/ui/components/auth-layout'
import { Button } from '@/ui/components/ui/button'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/ui/card'
import { ShumaiLogo } from '@/ui/components/ui/icons'
import { Input } from '@/ui/components/ui/input'
import { Label } from '@/ui/components/ui/label'
import { signUp } from '@/ui/lib/auth-client'
import { m } from '@/ui/paraglide/messages.js'
import { getLocale, setLocale } from '@/ui/paraglide/runtime.js'
import { useAuthStore } from '@/ui/stores/auth'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Loader2, Lock, Mail, User, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'

const signupSchema = z.object({
  name: z.string().trim().min(1, m.name_is_required()),
  email: z.string().email(m.invalid_email_address()),
  password: z.string().min(3, m.password_min_length()),
  inviteCode: z.string().optional(),
})

type SignupSchema = z.infer<typeof signupSchema>

function SignupPage() {
  const navigate = useNavigate()
  const search = Route.useSearch()
  const inviteCode = search.inviteCode
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [locale, setLocaleState] = useState<'en' | 'zh' | 'ko' | 'pt-BR'>(() => {
    const activeLocale = getLocale()
    return activeLocale === 'zh' || activeLocale === 'ko' || activeLocale === 'pt-BR'
      ? activeLocale
      : 'en'
  })

  const handleLocaleChange = (newLocale: 'en' | 'zh' | 'ko' | 'pt-BR') => {
    setLocaleState(newLocale)
    setLocale(newLocale)
  }

  const { data: inviteInfo } = useQuery({
    queryKey: ['invite', inviteCode],
    queryFn: async () => {
      const res = await client.api.invite[':code'].$get({
        param: { code: inviteCode! },
      })
      if (!res.ok) {
        throw new Error('Failed to fetch invite info')
      }
      return await res.json()
    },
    enabled: !!inviteCode,
  })

  const { data: signupInfo, isLoading: isSignupInfoLoading } = useQuery({
    queryKey: ['/signup-info'],
    queryFn: async () => {
      const res = await client.api['signup-info'].$get()
      if (!res.ok) throw new Error('Failed to fetch signup info')
      return await res.json()
    },
  })

  const setUser = useAuthStore((state) => state.setUser)

  const form = useForm<SignupSchema>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: '',
      inviteCode: inviteCode,
    },
  })

  const onSubmit = async (data: SignupSchema) => {
    setLoading(true)
    setError(null)
    const request = {
      email: data.email,
      password: data.password,
      name: data.name,
      inviteCode: data.inviteCode,
      locale,
    } satisfies SignupSchema & { locale: typeof locale }
    const { data: session, error: signUpError } = await signUp.email(request)

    setLoading(false)
    if (signUpError) {
      setError(signUpError.message || m.signup_failed())
      return
    }

    if (session) {
      setUser(session.user)
      navigate({ to: '/' })
    }
  }

  if (isSignupInfoLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-zinc-100/80 dark:bg-black">
        <div className="relative flex flex-col items-center">
          <ShumaiLogo className="h-16 w-16 animate-pulse mb-4 text-rose-500 shadow-xl rounded-2xl" />
          <Loader2 className="h-6 w-6 animate-spin text-rose-500/70" />
        </div>
      </div>
    )
  }

  const isFirstUser = signupInfo?.initialized === false
  const isPublicSignupDisabled = !isFirstUser && !inviteCode

  if (isPublicSignupDisabled) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-4 md:p-8 bg-zinc-100/80 dark:bg-black font-sans overflow-hidden relative">
        {/* Background Mesh Blobs */}
        <div className="bg-rose-500/10 dark:bg-rose-600/5 w-[500px] h-[500px] rounded-full blur-[120px] absolute top-[-10%] left-[-10%] animate-drift-slow" />
        <div className="bg-orange-500/10 dark:bg-orange-600/5 w-[500px] h-[500px] rounded-full blur-[120px] absolute bottom-[-10%] right-[-10%] animate-drift-medium" />

        <Card className="w-full max-w-md relative z-10 border border-zinc-200 dark:border-zinc-850 shadow-2xl bg-white dark:bg-zinc-900 rounded-3xl overflow-hidden">
          <CardHeader className="text-center pt-8 pb-4">
            <div className="flex justify-center mb-4">
              <ShumaiLogo className="h-16 w-16 shadow-lg shadow-rose-500/10 rounded-2xl" />
            </div>
            <CardTitle className="text-2xl font-bold tracking-tight bg-gradient-to-r from-rose-500 to-orange-500 bg-clip-text text-transparent">
              {m.registration_disabled()}
            </CardTitle>
            <CardDescription className="mt-2 text-zinc-600 dark:text-zinc-400">
              {m.registration_disabled_description()}
            </CardDescription>
          </CardHeader>
          <CardFooter className="flex flex-col gap-4 pb-8 text-center text-sm border-t border-zinc-200/30 dark:border-zinc-800/30 pt-6">
            <p className="text-zinc-500 dark:text-zinc-400">
              {m.already_have_account()}{' '}
              <a
                href="/login"
                className="font-semibold text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300 transition-colors hover:underline inline-flex items-center gap-1"
              >
                {m.login_here()} <ArrowRight className="w-3.5 h-3.5" />
              </a>
            </p>
          </CardFooter>
        </Card>
      </div>
    )
  }

  return (
    <AuthLayout>
      <div className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
          {m.create_account()}
        </h1>
        <p className="text-zinc-500 dark:text-zinc-400 text-sm mt-1 mb-4">{m.signup_subtitle()}</p>

        {/* Context Banners (First User / Invite Info) */}
        {isFirstUser && (
          <div className="flex items-start gap-3 p-3 bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 rounded-2xl text-xs leading-relaxed font-medium">
            <span>🎉</span>
            <span>{m.first_user_notice()}</span>
          </div>
        )}
        {inviteInfo && !('error' in inviteInfo) && (
          <div className="flex items-start gap-3 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-800 dark:text-rose-300 rounded-2xl text-xs leading-relaxed font-medium mt-3">
            <span>👋</span>
            <span>
              {m.invite_join_message({
                inviterName: inviteInfo.inviterName,
                targetName: inviteInfo.projectName || inviteInfo.teamName,
                role: inviteInfo.role,
              })}
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className="mb-6 p-3 bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 rounded-xl text-sm text-center font-medium">
          {error}
        </div>
      )}

      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
        <div className="space-y-2">
          <Label
            htmlFor="name"
            className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 tracking-wide uppercase"
          >
            {m.name()}
          </Label>
          <div className="relative group">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 dark:text-zinc-600 transition-colors group-focus-within:text-rose-500" />
            <Input
              id="name"
              {...form.register('name')}
              placeholder={m.name_placeholder()}
              autoComplete="name"
              className="pl-10.5 h-11 border-zinc-200 dark:border-zinc-800 focus-visible:ring-rose-500/50 focus-visible:border-rose-500 rounded-xl transition-all shadow-sm"
            />
          </div>
          {form.formState.errors.name && (
            <p className="text-red-500 text-xs font-medium">{form.formState.errors.name.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label
            htmlFor="email"
            className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 tracking-wide uppercase"
          >
            {m.email_address()}
          </Label>
          <div className="relative group">
            <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 dark:text-zinc-600 transition-colors group-focus-within:text-rose-500" />
            <Input
              id="email"
              {...form.register('email')}
              placeholder="you@example.com"
              type="email"
              className="pl-10.5 h-11 border-zinc-200 dark:border-zinc-800 focus-visible:ring-rose-500/50 focus-visible:border-rose-500 rounded-xl transition-all shadow-sm"
            />
          </div>
          {form.formState.errors.email && (
            <p className="text-red-500 text-xs font-medium">
              {form.formState.errors.email.message}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label
            htmlFor="password"
            className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 tracking-wide uppercase"
          >
            {m.password()}
          </Label>
          <div className="relative group">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 dark:text-zinc-600 transition-colors group-focus-within:text-rose-500" />
            <Input
              id="password"
              type="password"
              {...form.register('password')}
              placeholder={m.password_min_placeholder()}
              className="pl-10.5 h-11 border-zinc-200 dark:border-zinc-800 focus-visible:ring-rose-500/50 focus-visible:border-rose-500 rounded-xl transition-all shadow-sm"
            />
          </div>
          {form.formState.errors.password && (
            <p className="text-red-500 text-xs font-medium">
              {form.formState.errors.password.message}
            </p>
          )}
        </div>

        <Button
          type="submit"
          className="w-full h-11 bg-gradient-to-r from-rose-500 to-orange-500 hover:from-rose-600 hover:to-orange-600 text-white font-semibold rounded-xl shadow-md shadow-rose-500/10 hover:shadow-rose-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 border-0"
          disabled={loading}
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {m.creating_account()}
            </>
          ) : (
            <>
              <UserPlus className="w-4 h-4" />
              {m.sign_up()}
            </>
          )}
        </Button>
      </form>

      <div className="mt-6 pt-4 border-t border-zinc-200/30 dark:border-zinc-800/30 text-center text-sm flex flex-col gap-16">
        <div>
          <span className="text-zinc-500 dark:text-zinc-400">{m.already_have_account()} </span>
          <a
            href="/login"
            className="font-semibold text-rose-500 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-300 transition-colors hover:underline inline-flex items-center gap-0.5"
          >
            {m.login()} <ArrowRight className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="flex items-center self-end gap-2 text-[11px] text-zinc-400 dark:text-zinc-500">
          <button
            type="button"
            onClick={() => handleLocaleChange('en')}
            className={`cursor-pointer hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors ${
              locale === 'en' ? 'font-bold text-rose-500 dark:text-rose-400' : ''
            }`}
          >
            English
          </button>
          <span className="text-zinc-300 dark:text-zinc-850">/</span>
          <button
            type="button"
            onClick={() => handleLocaleChange('zh')}
            className={`cursor-pointer hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors ${
              locale === 'zh' ? 'font-bold text-rose-500 dark:text-rose-400' : ''
            }`}
          >
            中文
          </button>
          <span className="text-zinc-300 dark:text-zinc-850">/</span>
          <button
            type="button"
            onClick={() => handleLocaleChange('ko')}
            className={`cursor-pointer hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors ${
              locale === 'ko' ? 'font-bold text-rose-500 dark:text-rose-400' : ''
            }`}
          >
            한국어
          </button>
          <span className="text-zinc-300 dark:text-zinc-850">/</span>
          <button
            type="button"
            onClick={() => handleLocaleChange('pt-BR')}
            className={`cursor-pointer hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors ${
              locale === 'pt-BR' ? 'font-bold text-rose-500 dark:text-rose-400' : ''
            }`}
          >
            Português
          </button>
        </div>
      </div>
    </AuthLayout>
  )
}

export const Route = createFileRoute('/signup')({
  component: SignupPage,
  validateSearch: (search: Record<string, unknown>) => {
    return {
      inviteCode:
        typeof search.inviteCode === 'string' ? search.inviteCode || undefined : undefined,
    }
  },
  beforeLoad: () => {
    if (useAuthStore.getState().user) {
      throw redirect({
        to: '/',
      })
    }
  },
})
