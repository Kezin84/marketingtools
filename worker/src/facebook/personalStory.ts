import crypto from 'node:crypto';
import type { PersonalAccountRecord } from './facebookPersonalStore';
import { dig, mutate, mutationError, relayVars } from './personalWeb';

/**
 * Lệnh đăng bài mà trang web Facebook gửi khi bấm Đăng: lên tường, vào nhóm, đăng kèm nhiều nhóm,
 * hoặc share một bài có sẵn vào nhóm.
 */
export interface StoryInput {
  /** Mã chống đăng trùng, gọi lại cùng mã thì Facebook không tạo bài mới */
  token: string;
  text: string;
  photoIds: string[];
  /** Đăng lên tường, bỏ trống nếu đăng vào nhóm */
  privacy?: 'EVERYONE' | 'FRIENDS' | 'SELF';
  tagIds?: string[];
  placeId?: string;
  /** Mã nhóm nhận bài */
  group?: string;
  /** Các nhóm nhận kèm trong cùng một lần đăng */
  alsoTo?: string[];
  /** Mã bài được share */
  share?: string;
}
export interface StoryResult {
  url: string;
  /** Mã bài, để share tiếp. Rỗng = Facebook không cho biết */
  id: string;
  /** Nhóm bắt duyệt bài trước khi hiện */
  pending: boolean;
}

// Lấy từ mã nguồn trang web Facebook ngày 2026-12-23, Facebook đổi thì phải cập nhật
const POST_DOC_ID = '29185817177780299';
const RELAY_PROVIDERS: Record<string, boolean | number | string> = {
  ...Object.fromEntries(
    [
      'CometFeedShareMedia_shouldPrefetchShareImage',
      'CometFeedStory_enable_post_permalink_white_space_click',
      'CometFeedStory_enable_reactor_facepile',
      'CometImmersivePhotoCanUserDisable3DMotion',
      'CometUFICommentActionLinkStableIDs',
      'CometUFICommentActionLinksRewriteEnabled',
      'CometUFICommentAvatarStickerAnimatedImage',
      'CometUFIReactionsEnableShortName',
      'CometUFIShareActionMigration',
      'CometUFISingleLineUFI',
      'CometUFI_dedicated_comment_routable_dialog_gk',
      'FBReelsIFUTileContent_reelsIFUPlayOnHover',
      'FBReelsMediaFooter_comet_enable_reels_ads_gk',
      'FBReels_deprecate_short_form_video_context_gk',
      'FBReels_enable_view_dubbed_audio_type_gk',
      'GHLShouldChangeAdIdFieldName',
      'GHLShouldChangeSponsoredAuctionDistanceFieldName',
      'GHLShouldChangeSponsoredDataFieldName',
      'GHLShouldUseSponsoredAuctionLabelFieldNameV1',
      'GHLShouldUseSponsoredAuctionLabelFieldNameV2',
      'GeminiUFISaveToKnowledgeHubGK',
      'IsMergQAPolls',
      'IsWorkUser',
      'ShouldEnableBakedInTextStories',
      'ShowWorkplaceAgentAttribution',
      'StoriesShouldEnablePhotosensitiveContentWarning',
      'StoriesShouldIncludeFbNotes',
      'TestPilotShouldIncludeDemoAdUseCase',
      'WorkCometIsEmployeeGKProvider',
      'groups_comet_use_glv',
      'relay_provider_comet_ufi_ssr_seo_defer',
    ].map((name) => [name, false])
  ),
  CometUFICommentAutoTranslationType: 'ORIGINAL',
  GroupsCometGYSJFeedItemHeight: 206,
};

/** Bài Facebook còn đang xử lý thì chỉ có mã dạng mã hoá: "S:_I<nick>:<bài>:..." */
export function storyNumber(story: unknown, storyId: unknown): string {
  for (const v of [dig(story, 'post_id'), dig(story, 'legacy_story_hideable_id')])
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
  for (const v of [dig(story, 'id'), storyId]) {
    if (typeof v !== 'string') continue;
    const m = Buffer.from(v, 'base64')
      .toString('utf8')
      .match(/^S:_I\d+:(?:VK:)?(\d+)/);
    if (m) return m[1];
  }
  return '';
}

export async function createStory(rec: PersonalAccountRecord, s: StoryInput): Promise<StoryResult> {
  const inGroup = Boolean(s.group) && !s.share;
  const surface = s.share
    ? ['share_modal', 'feed_story', 'share']
    : inGroup
      ? ['inline_composer', 'group', 'group']
      : ['inline_composer', 'newsfeed', ''];
  const variables = {
    input: {
      composer_entry_point: surface[0],
      composer_source_surface: surface[1],
      ...(surface[2] ? { composer_type: surface[2] } : {}),
      idempotence_token: `${s.token}_FEED`,
      source: 'WWW',
      attachments: s.share
        ? [
            {
              link: {
                share_scrape_data: JSON.stringify({ share_type: 22, share_params: [s.share] }),
              },
            },
          ]
        : s.photoIds.map((id) => ({ photo: { id } })),
      audience: s.group
        ? { to_id: s.group }
        : {
            privacy: {
              allow: [],
              base_state: s.privacy || 'SELF',
              deny: [],
              tag_expansion_state: 'UNSPECIFIED',
            },
          },
      ...(s.alsoTo?.length
        ? { groups_schedule_xposting: s.alsoTo.map((id) => ({ xpost_audience: { to_id: id } })) }
        : {}),
      message: { ranges: [], text: s.text },
      with_tags_ids: s.tagIds?.length ? s.tagIds : null,
      ...(s.placeId ? { explicit_place_id: s.placeId } : {}),
      inline_activities: [],
      text_format_preset_id: '0',
      logging: { composer_session_id: crypto.randomUUID() },
      tracking: [null],
      actor_id: rec.uid,
      client_mutation_id: '1',
    },
    feedLocation: inGroup ? 'GROUP' : 'NEWSFEED',
    feedbackSource: inGroup ? 0 : 1,
    focusCommentID: null,
    gridMediaWidth: null,
    groupID: null,
    scale: 1,
    privacySelectorRenderLocation: 'COMET_STREAM',
    checkPhotosToReelsUpsellEligibility: false,
    renderLocation: inGroup ? 'group' : 'homepage_stream',
    useDefaultActor: false,
    inviteShortLinkKey: null,
    isFeed: !inGroup,
    isFundraiser: false,
    isFunFactPost: false,
    isGroup: inGroup,
    isEvent: false,
    isTimeline: false,
    isSocialLearning: false,
    isPageNewsFeed: false,
    isProfileReviews: false,
    isWorkSharedDraft: false,
    hashtag: null,
    canUserManageOffers: false,
    ...relayVars(RELAY_PROVIDERS),
  };
  const { lines, res } = await mutate(rec, 'ComposerStoryCreateMutation', POST_DOC_ID, variables);
  for (const line of lines) {
    const created = dig(line, 'data', 'story_create');
    const story = dig(created, 'story');
    const storyId = dig(created, 'story_id');
    // Có mã mà chưa có bài: Facebook còn đang xử lý ảnh nhưng đã nhận
    if (!story && !storyId) continue;
    const url = dig(story, 'url');
    return {
      url: typeof url === 'string' && url.startsWith('https://') ? url : '',
      id: storyNumber(story, storyId),
      pending: Boolean(dig(story, 'if_viewer_can_learn_more_about_pending_post')),
    };
  }
  throw mutationError(lines, res);
}
