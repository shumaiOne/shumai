import { mapToInviteInfo } from './invite-info'
import { Hono } from 'hono'
import { inviteService } from '@shumai/core/src/invite/invite'

const app = new Hono()

const route = app.get('/invite/:code', async (c) => {
  const code = c.req.param('code')
  try {
    const inv = await inviteService.getInvite(code)
    return c.json(mapToInviteInfo(inv))
  } catch {
    return c.json({ error: 'Not found' }, 404)
  }
})

export default route
