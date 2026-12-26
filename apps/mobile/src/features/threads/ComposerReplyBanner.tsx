import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { assistantCitationLabel } from "@t3tools/shared/assistantCitations";
import { useGT } from "gt-react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { Notice } from "../../components/ui/Notice";
import { setComposerDraftReplyTo, useComposerDraft } from "../../state/use-composer-drafts";
import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

export function ComposerReplyBanner(props: {
  readonly draftKey: string;
  /** The thread on screen; a reply to another thread's response opens that thread. */
  readonly threadKey: string;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const { replyTo } = useComposerDraft(props.draftKey);
  if (!replyTo) return null;
  const titles = replyTo.subagents?.map((subagent) => subagent.title).join(", ");

  return (
    <Animated.View
      className="shrink-0 px-4 pb-3"
      entering={FadeInDown.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <Notice
        message={assistantCitationLabel(replyTo.citation)}
        icon="arrowshape.turn.up.left"
        floating
        action={{
          title: titles
            ? gt`Replying to ${{ titles }}`
            : gt({ context: "banner title; the message being replied to follows" })`Replying to`,
          onPress: () => {
            const responseThreadKey = scopedThreadKey(replyTo.citation);
            requestThreadMessageJump(responseThreadKey, replyTo.citation.messageId);
            if (responseThreadKey !== props.threadKey) openLinkedThread(replyTo.citation);
          },
        }}
        onDismiss={
          props.disabled ? undefined : () => setComposerDraftReplyTo(props.draftKey, undefined)
        }
        dismissLabel={gt`Cancel reply`}
      />
    </Animated.View>
  );
}
