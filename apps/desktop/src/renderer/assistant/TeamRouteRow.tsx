import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { TeamPostRole, TeamRoute, TeamRouteBackend } from '@chaeyn/maru-protocol'
import { useContext, useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { useServerFeature } from '../update/useServerFeature'
import { AgentAvatar } from './Avatar'
import { useAssistant, useAssistantSelector, usePortalContainer } from './context'
import { ThreadContext } from './thread-context'
import { showToast } from './toasts'
import './team-route.css'

const ROLE: Record<TeamPostRole, MessageKey> = {
  answer: 'chat.teamRoute.answers',
  work: 'chat.teamRoute.works',
  read: 'chat.teamRoute.reads',
}

const BACKEND: Record<TeamRouteBackend, MessageKey> = {
  jev: 'chat.teamRoute.byJev',
  leader: 'chat.teamRoute.byLeader',
  rules: 'chat.teamRoute.byRules',
}

type Rerouted = { readonly from: string; readonly route: TeamRoute }

export function TeamRouteRow({ post, route }: { post: string; route: TeamRoute }) {
  const t = useT()
  const { store } = useAssistant()
  const { mentionMembers } = useContext(ThreadContext)
  const container = usePortalContainer()
  const agents = useAssistantSelector((state) => state.index.agents)
  const feature = useServerFeature('team.reroute')
  const [rerouted, setRerouted] = useState<Rerouted | null>(null)
  const [busy, setBusy] = useState(false)
  const routeKey = JSON.stringify(route)
  const shown = rerouted?.from === routeKey ? rerouted.route : route
  const nameOf = (bot: string) =>
    mentionMembers.find((member) => member.id === bot)?.displayName ||
    agents.find((agent) => agent.id === bot)?.name ||
    bot
  const answering = new Set(
    shown.roles.filter((item) => item.role === 'answer').map((item) => item.bot),
  )
  const candidates = mentionMembers.filter((member) => !answering.has(member.id))
  const done = shown.done.filter((bot) => shown.roles.some((item) => item.bot === bot))

  const reroute = async (bot: string) => {
    if (busy) return
    setBusy(true)
    const result = await store.rerouteTeamPost(post, bot)
    setBusy(false)
    if (result.ok) setRerouted({ from: routeKey, route: result.route })
    else
      showToast(t('chat.teamRoute.couldnt', { error: result.error }), undefined, { tone: 'error' })
  }

  return (
    <div className="team-route" data-team-route={post} data-backend={shown.backend}>
      <span className="team-route-line" title={t(BACKEND[shown.backend])}>
        {shown.roles.map((item) => t(ROLE[item.role], { name: nameOf(item.bot) })).join(' · ')}
      </span>
      {done.length > 0 && (
        <span
          className="team-route-receipts"
          role="img"
          aria-label={t('chat.teamRoute.readBy', { names: done.map(nameOf).join(', ') })}
          title={t('chat.teamRoute.readBy', { names: done.map(nameOf).join(', ') })}
        >
          {done.map((bot) => (
            <AgentAvatar key={bot} id={bot} name={nameOf(bot)} size="xs" />
          ))}
        </span>
      )}
      {feature.kind === 'ready' && candidates.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger className="link-button team-route-fix" disabled={busy}>
            {t('chat.teamRoute.letAnswer')}
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={container}>
            <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
              {candidates.map((member) => (
                <DropdownMenu.Item
                  key={member.id}
                  className="menu-item"
                  onSelect={() => void reroute(member.id)}
                >
                  {t('chat.teamRoute.letNameAnswer', { name: member.displayName || member.name })}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </div>
  )
}
