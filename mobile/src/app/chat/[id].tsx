import { useT } from "../../i18n";
import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { goBack } from "../../components/FloatingHeader";
import { ArrowUp, ChevronLeft, Square } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BotAvatar } from "../../avatar/BotAvatar";
import { ApprovalCard } from "../../components/ApprovalCard";
import { ConnectionBanner } from "../../components/ConnectionBanner";
import { Glass } from "../../components/Glass";
import { IconButton } from "../../components/IconButton";
import {
  DraftRow,
  MessageRow,
  StepGroup,
  TimeSeparator,
} from "../../components/MessageRow";
import { Text } from "../../components/Text";
import { radius, useTheme } from "../../components/theme";
import type { Approval, Bot, Message } from "../../protocol";
import {
  loadOlder,
  markRead,
  openChat,
  sendMessage,
  stopTurn,
  useMaru,
} from "../../lib/store";

type Row =
  | { key: string; kind: "message"; message: Message; speaker?: Bot }
  | { key: string; kind: "steps"; steps: Message[] }
  | { key: string; kind: "time"; at: string }
  | { key: string; kind: "draft"; text: string; speaker?: Bot }
  | { key: string; kind: "approval"; approval: Approval };

const GAP_MS = 30 * 60 * 1000;

function tap() {
  if (Platform.OS !== "web")
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

export default function Chat() {
  const t = useTheme();
  const { t: tr } = useT();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversation = useMaru((s) => s.conversations[id]);
  const bots = useMaru((s) => s.bots);
  const conversations = useMaru((s) => s.conversations);
  const approvals = useMaru((s) => s.approvals);
  const chat = useMaru((s) => s.chats[id]);
  const connected = useMaru((s) => s.connection?.kind === "connected");
  const bot = conversation ? bots[conversation.bot] : undefined;
  const isTeam = conversation?.kind === "team";
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [composerHeight, setComposerHeight] = useState(72);

  useEffect(() => {
    void openChat(id);
  }, [id]);
  useEffect(() => {
    void markRead(id);
  }, [id, conversation?.lastSeq]);

  const speakerOf = useMemo(() => {
    const seats = new Map(
      (conversation?.seats ?? []).map((s) => [s.conversation, s.bot]),
    );
    return (message: Message): Bot | undefined => {
      if (!isTeam) return undefined;
      const tag = "team" in message ? message.team : undefined;
      const botId = tag
        ? (seats.get(tag.conversation) ?? conversations[tag.conversation]?.bot)
        : conversation?.bot;
      return botId ? bots[botId] : undefined;
    };
  }, [conversation, conversations, bots, isTeam]);

  const rows = useMemo<Row[]>(() => {
    if (!chat) return [];
    const ordered = Object.values(chat.messages)
      .filter((m) => !m.replaced)
      .sort((a, b) => a.seq - b.seq);
    const list: Row[] = [];
    let last = 0;
    let lastSpeaker: string | undefined;
    for (const m of ordered) {
      const at = Date.parse(m.createdAt);
      if (at - last > GAP_MS) {
        list.push({ key: `t-${m.id}`, kind: "time", at: m.createdAt });
        lastSpeaker = undefined;
      }
      last = at;
      const speaker = m.kind === "assistant" ? speakerOf(m) : undefined;

      const showSpeaker =
        speaker && speaker.id !== lastSpeaker ? speaker : undefined;
      if (m.kind === "assistant") lastSpeaker = speaker?.id;
      if (m.kind === "user") lastSpeaker = undefined;
      if (m.kind === "step") {
        const prev = list[list.length - 1];
        if (prev?.kind === "steps") prev.steps.push(m);
        else list.push({ key: `s-${m.id}`, kind: "steps", steps: [m] });
        continue;
      }
      list.push({
        key: m.id,
        kind: "message",
        message: m,
        speaker: showSpeaker,
      });
    }
    if (chat.draft && !chat.messages[chat.draft.message]) {
      list.push({
        key: `d-${chat.draft.turn}`,
        kind: "draft",
        text: chat.draft.text,
        speaker: isTeam ? bot : undefined,
      });
    }
    for (const a of Object.values(approvals)) {
      if (a.state === "pending" && a.conversation === id)
        list.push({ key: `a-${a.id}`, kind: "approval", approval: a });
    }
    return list.reverse();
  }, [chat, approvals, id, speakerOf, isTeam, bot]);

  const running = useMemo(
    () =>
      chat
        ? Object.values(chat.turns).some((turn) => turn.state === "running")
        : false,
    [chat],
  );

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    tap();
    setError(null);
    setText("");
    try {
      await sendMessage(id, body);
    } catch (e) {
      setText(body);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const stop = async () => {
    tap();
    try {
      await stopTurn(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const name = conversation?.title ?? bot?.name ?? "";
  const headerTop = insets.top + 6;
  const members = (conversation?.members ?? [])
    .map((m) => bots[m.bot])
    .filter((b): b is Bot => !!b);
  const canSend = connected && text.trim().length > 0;
  const empty = chat && !chat.loading && rows.length === 0;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: t.pane }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flex: 1 }}>
        {empty && bot ? (
          <View
            style={[
              styles.empty,
              { paddingBottom: composerHeight, paddingTop: headerTop + 50 },
            ]}
          >
            <BotAvatar botId={bot.id} appearance={bot.appearance} size={88} />
            <Text variant="title2" weight="semibold">
              {name}
            </Text>
            <Text variant="subhead" tone="tertiary">
              {tr("chat.emptyHint")}
            </Text>
          </View>
        ) : (
          <FlatList
            inverted
            data={rows}
            keyExtractor={(r) => r.key}

            contentContainerStyle={[
              styles.thread,
              { paddingTop: composerHeight + 8, paddingBottom: headerTop + 56 },
            ]}
            scrollIndicatorInsets={{
              top: composerHeight,
              bottom: headerTop + 50,
            }}
            keyboardDismissMode="interactive"
            renderItem={({ item }) => {
              switch (item.kind) {
                case "message":
                  return (
                    <MessageRow message={item.message} speaker={item.speaker} />
                  );
                case "steps":
                  return <StepGroup steps={item.steps} />;
                case "time":
                  return <TimeSeparator at={item.at} />;
                case "draft":
                  return <DraftRow text={item.text} speaker={item.speaker} />;
                case "approval":
                  return (
                    <View style={{ marginTop: 14 }}>
                      <ApprovalCard approval={item.approval} />
                    </View>
                  );
              }
            }}
            onEndReached={() => void loadOlder(id)}
            onEndReachedThreshold={0.3}
            ListFooterComponent={
              chat?.loading ? (
                <ActivityIndicator style={{ margin: 16 }} />
              ) : undefined
            }
          />
        )}

        <View
          pointerEvents="none"
          style={[
            styles.statusShade,
            { height: insets.top, backgroundColor: t.pane },
          ]}
        />
        <View
          pointerEvents="box-none"
          style={[styles.header, { top: headerTop }]}
        >
          <IconButton
            icon={ChevronLeft}
            label={tr("common.back")}
            onPress={goBack}
          />
          {bot ? (
            <Pressable
              disabled={isTeam}
              onPress={() =>
                router.push({ pathname: "/bot/[id]", params: { id: bot.id } })
              }
              accessibilityLabel={tr("bot.title")}
              style={({ pressed }) => ({
                flexShrink: 1,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Glass interactive style={styles.titlePill}>
                {isTeam && members.length > 0 ? (
                  <View style={{ flexDirection: "row" }}>
                    {members.slice(0, 3).map((m, i) => (
                      <View key={m.id} style={{ marginLeft: i ? -8 : 0 }}>
                        <BotAvatar
                          botId={m.id}
                          appearance={m.appearance}
                          size={26}
                        />
                      </View>
                    ))}
                  </View>
                ) : (
                  <BotAvatar
                    botId={bot.id}
                    appearance={bot.appearance}
                    size={28}
                  />
                )}
                <Text
                  variant="headline"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ flexShrink: 1 }}
                >
                  {name}
                </Text>
              </Glass>
            </Pressable>
          ) : (
            <View />
          )}
          <View style={{ width: 44 }} />
        </View>
        <View
          pointerEvents="box-none"
          style={[styles.banner, { top: headerTop + 50 }]}
        >
          <ConnectionBanner />
        </View>

        <View
          style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 10) }]}
          onLayout={(e) => setComposerHeight(e.nativeEvent.layout.height)}
          pointerEvents="box-none"
        >
          {error && (
            <Text
              variant="footnote"
              tone="danger"
              style={{ paddingHorizontal: 8, paddingBottom: 6 }}
            >
              {error}
            </Text>
          )}
          <Glass interactive style={styles.composer}>
            <TextInput
              style={[styles.input, { color: t.text }]}
              value={text}
              onChangeText={setText}
              placeholder={
                connected
                  ? tr("chat.placeholder", { name: bot?.name ?? "Maru" })
                  : tr("chat.offlinePlaceholder")
              }
              placeholderTextColor={t.textSecondary}
              multiline
            />
            {running && !text ? (
              <Pressable
                onPress={stop}
                accessibilityLabel={tr("chat.stop")}
                style={[styles.send, { backgroundColor: t.primary }]}
              >
                <Square size={13} color={t.onPrimary} fill={t.onPrimary} />
              </Pressable>
            ) : (
              <Pressable
                onPress={send}
                disabled={!canSend}
                accessibilityLabel={tr("chat.send")}
                style={({ pressed }) => [
                  styles.send,
                  {
                    backgroundColor: canSend ? t.primary : t.active,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <ArrowUp
                  size={20}
                  color={canSend ? t.onPrimary : t.textTertiary}
                  strokeWidth={2.4}
                />
              </Pressable>
            )}
          </Glass>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  statusShade: { position: "absolute", left: 0, right: 0, top: 0 },
  header: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  titlePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 44,
    borderRadius: radius.pill,
    paddingLeft: 8,
    paddingRight: 16,
    maxWidth: 240,
  },
  banner: { position: "absolute", left: 0, right: 0 },
  thread: { paddingHorizontal: 18, paddingVertical: 12 },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingBottom: 60,
  },
  dock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingTop: 6,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderRadius: radius.composer,
    paddingLeft: 18,
    paddingRight: 7,
    paddingVertical: 7,
    minHeight: 52,
  },
  input: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    maxHeight: 150,
    paddingTop: 8,
    paddingBottom: 8,
  },
  send: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
});
