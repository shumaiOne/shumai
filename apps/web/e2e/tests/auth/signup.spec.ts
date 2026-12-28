import { expect, test } from '../../fixtures'
import { E2E_PASSWORD, uniqueEmail } from '../../helpers/auth'
import { signupViaUi } from '../../helpers/ui'

test('should sign up as the first user and become the team owner', async ({ page, prisma }) => {
  const email = uniqueEmail('signup')
  const password = E2E_PASSWORD

  const teamId = await signupViaUi(page, '  Jamie Tan  ', email, password)

  // The first user is redirected to their single team
  await expect(page).toHaveURL(/\/teams\/[^/]+/)
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()

  // The new user exists and is the owner of the team
  const user = await prisma.user.findUnique({ where: { email } })
  expect(user).not.toBeNull()
  expect(user!.name).toBe('Jamie Tan')

  const membership = await prisma.teamMember.findUnique({
    where: { teamIdUserId: { teamId, userId: user!.id } },
  })
  expect(membership?.role).toBe('owner')
  expect(membership?.scope).toBe('team')
})

test('should ask for a name instead of falling back to the email address', async ({
  page,
  prisma,
}) => {
  const email = uniqueEmail('signup-no-name')

  await page.goto('/signup')
  await page.fill('#name', '   ')
  await page.fill('#email', email)
  await page.fill('#password', E2E_PASSWORD)
  await page.click('button[type="submit"]')

  await expect(page.getByText('Name is required')).toBeVisible()
  await expect(page).toHaveURL(/\/signup/)
  expect(await prisma.user.findUnique({ where: { email } })).toBeNull()
})
