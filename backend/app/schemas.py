from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, EmailStr, Field, model_validator


class SocialLinks(BaseModel):
    instagram: str = ""
    tiktok: str = ""
    youtube: str = ""
    x: str = ""


class ProfileVisibility(BaseModel):
    show_click_count: bool = True
    show_crew_count: bool = True
    show_following_count: bool = True
    show_wins_count: bool = True
    show_rating_count: bool = True
    show_bio: bool = True
    show_goals: bool = True
    show_location: bool = True
    show_website: bool = True
    show_trainer_badge: bool = True
    show_highlights: bool = True


class UserSettings(BaseModel):
    private_account: bool = False
    allow_dm_from_non_crew: bool = True
    show_activity_status: bool = True
    push_notifications_enabled: bool = True
    email_notifications_enabled: bool = True
    autoplay_videos: bool = True
    workout_reminders_enabled: bool = False
    login_alerts_enabled: bool = True
    discoverable_by_email: bool = False
    comment_filter_enabled: bool = True
    manual_tag_approval: bool = False
    allow_mentions_from_non_crew: bool = True
    remix_enabled: bool = True
    allow_group_invites: bool = True
    read_receipts_enabled: bool = True
    live_alerts_enabled: bool = True
    promo_alerts_enabled: bool = False
    content_sensitivity_reduced: bool = False
    focus_mode_enabled: bool = False
    daily_reminder_enabled: bool = False
    notification_limit_enabled: bool = False
    data_saver_enabled: bool = False
    high_quality_uploads_enabled: bool = True
    captions_enabled: bool = True
    reduced_motion_enabled: bool = False
    creator_tools_enabled: bool = False
    partner_content_enabled: bool = False
    quick_replies_enabled: bool = False
    linked_sharing_enabled: bool = False
    allow_post_tags: bool = True
    allow_comment_replies: bool = True
    moment_archive_enabled: bool = True


class RegisterBody(BaseModel):
    email: EmailStr
    password: str
    name: str
    username: str


class LoginBody(BaseModel):
    email: EmailStr
    password: str


class VerifyEmailRequestBody(BaseModel):
    email: EmailStr


class VerifyEmailConfirmBody(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)


class ForgotPasswordBody(BaseModel):
    email: EmailStr


class ResetPasswordBody(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=8, max_length=128)


class GoogleSessionBody(BaseModel):
    id_token: str


class TwoFactorLoginVerifyBody(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)


class TwoFactorResendBody(BaseModel):
    email: EmailStr


class TwoFactorEnableRequestBody(BaseModel):
    current_password: str


class TwoFactorEnableConfirmBody(BaseModel):
    code: str = Field(min_length=4, max_length=12)


class TwoFactorDisableBody(BaseModel):
    current_password: str


class RevokeSessionBody(BaseModel):
    session_id: str


class UserPublic(BaseModel):
    user_id: str
    email: str
    two_factor_enabled: bool = False
    name: str
    username: str
    phone: str = ""
    avatar: str = ""
    bio: str = ""
    pronouns: str = ""
    location: str = ""
    website: str = ""
    social_links: SocialLinks = SocialLinks()
    profile_visibility: ProfileVisibility = ProfileVisibility()
    goals: List[str] = []
    is_trainer: bool = False
    account_type: str = "personal"
    profile_category: str = ""
    verified_profile: bool = False
    chat_public_key: str = ""
    email_verified: bool = False
    tier: str = "Beginner"
    rating: str = "0"
    wins: int = 0
    crew_count: int = 0
    following_count: int = 0
    profile_reaction_counts: Dict[str, str] = {}
    profile_total_reactions: str = "0"
    user_profile_reaction: Optional[str] = None
    is_private: bool = False
    has_requested_follow: bool = False
    created_at: datetime


class UpdateProfileBody(BaseModel):
    name: Optional[str] = None
    username: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    avatar: Optional[str] = None
    pronouns: Optional[str] = None
    location: Optional[str] = None
    website: Optional[str] = None
    social_links: Optional[SocialLinks] = None
    profile_visibility: Optional[ProfileVisibility] = None
    goals: Optional[List[str]] = None
    is_trainer: Optional[bool] = None
    account_type: Optional[str] = None
    profile_category: Optional[str] = None
    verified_profile: Optional[bool] = None


class UpdateSettingsBody(BaseModel):
    private_account: Optional[bool] = None
    allow_dm_from_non_crew: Optional[bool] = None
    show_activity_status: Optional[bool] = None
    push_notifications_enabled: Optional[bool] = None
    email_notifications_enabled: Optional[bool] = None
    autoplay_videos: Optional[bool] = None
    workout_reminders_enabled: Optional[bool] = None
    login_alerts_enabled: Optional[bool] = None
    discoverable_by_email: Optional[bool] = None
    comment_filter_enabled: Optional[bool] = None
    manual_tag_approval: Optional[bool] = None
    allow_mentions_from_non_crew: Optional[bool] = None
    remix_enabled: Optional[bool] = None
    allow_group_invites: Optional[bool] = None
    read_receipts_enabled: Optional[bool] = None
    live_alerts_enabled: Optional[bool] = None
    promo_alerts_enabled: Optional[bool] = None
    content_sensitivity_reduced: Optional[bool] = None
    focus_mode_enabled: Optional[bool] = None
    daily_reminder_enabled: Optional[bool] = None
    notification_limit_enabled: Optional[bool] = None
    data_saver_enabled: Optional[bool] = None
    high_quality_uploads_enabled: Optional[bool] = None
    captions_enabled: Optional[bool] = None
    reduced_motion_enabled: Optional[bool] = None
    creator_tools_enabled: Optional[bool] = None
    partner_content_enabled: Optional[bool] = None
    quick_replies_enabled: Optional[bool] = None
    linked_sharing_enabled: Optional[bool] = None
    allow_post_tags: Optional[bool] = None
    allow_comment_replies: Optional[bool] = None
    moment_archive_enabled: Optional[bool] = None


class ChangePasswordBody(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class DeleteAccountBody(BaseModel):
    password: str


class TwoFactorStatus(BaseModel):
    enabled: bool = False
    delivery: str = "email"
    email: str


class AuthSessionPublic(BaseModel):
    session_id: str
    user_id: str
    email: str
    auth_method: str
    platform: str = "unknown"
    device_name: str = ""
    user_agent: str = ""
    ip_address: str = ""
    created_at: datetime | None = None
    last_seen_at: datetime | None = None
    revoked_at: datetime | None = None
    is_current: bool = False


class PostCreate(BaseModel):
    media_url: str = Field(default="", max_length=1000)
    caption: str = Field(default="", max_length=2200)
    type: str = Field(default="post")
    title: str = Field(default="", max_length=160)
    body: str = Field(default="", max_length=12000)
    tagged_usernames: List[str] = []
    comments_enabled: bool = True
    hide_reaction_counts: bool = False
    hide_share_count: bool = False


class PostArchiveBody(BaseModel):
    archived: bool


class MomentHighlightCreateBody(BaseModel):
    title: str = Field(min_length=1, max_length=40)
    moment_ids: List[str] = []


class MomentHighlightUpdateBody(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=40)
    add_moment_ids: List[str] = []
    remove_moment_ids: List[str] = []


class ReactBody(BaseModel):
    reaction: str


class CommentCreateBody(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    parent_comment_id: Optional[str] = None


class CommentReactBody(BaseModel):
    reaction: str


class CommentUpdateBody(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class CommentReportBody(BaseModel):
    reason: str = Field(default="", max_length=300)


class FollowRequestRespondBody(BaseModel):
    accept: bool


class MetricCreate(BaseModel):
    weight_kg: Optional[float] = None
    body_fat: Optional[float] = None
    muscle_mass: Optional[float] = None
    note: str = Field(default="", max_length=300)


class WorkoutCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    exercises: List[Dict[str, Any]] = []
    duration_min: int = 0
    calories: int = 0
    note: str = Field(default="", max_length=500)


class StageInviteBody(BaseModel):
    opponent_id: str
    scheduled_at: datetime
    category: str = "Posing"
    duration_min: int = 5
    comments_enabled: bool = True


class StageRespondBody(BaseModel):
    accept: bool


class StageRateBody(BaseModel):
    target_user_id: str
    score: Optional[int] = None
    reaction: Optional[str] = None

    @model_validator(mode="after")
    def validate_rating_payload(self):
        if self.score is None and not self.reaction:
            raise ValueError("Provide a score or reaction")
        return self


class LiveStartBody(BaseModel):
    title: str = Field(default="", max_length=120)
    topic: str = Field(default="", max_length=120)
    cover_image: Optional[str] = Field(default=None, max_length=1000)
    comments_enabled: bool = True


class LiveGuestRespondBody(BaseModel):
    accept: bool


class CrewBody(BaseModel):
    user_id: str


class ChatCreateBody(BaseModel):
    type: str = "dm"
    participant_ids: List[str] = []
    name: Optional[str] = None
    avatar: Optional[str] = None
    description: str = Field(default="", max_length=300)


class MessageAttachmentBody(BaseModel):
    kind: str  # image | video | file | audio
    url: str
    name: str
    mime_type: Optional[str] = None
    size_bytes: Optional[int] = None
    thumbnail_url: Optional[str] = None
    public_id: Optional[str] = None
    resource_type: Optional[str] = None
    view_once: bool = False


class MessageCreateBody(BaseModel):
    text: str = Field(default="", max_length=4000)
    media_url: Optional[str] = None
    attachments: List[MessageAttachmentBody] = []
    reply_to_message_id: Optional[str] = None
    shared: Optional[Dict[str, str]] = None
    mentioned_user_ids: List[str] = []
    e2ee_enabled: bool = False
    e2ee_payload: Optional[Dict[str, Any]] = None


class ForwardMessageBody(BaseModel):
    source_chat_id: str
    message_id: str
    note: str = ""


class ChatReadBody(BaseModel):
    message_ids: List[str] = []


class MessageDeleteBody(BaseModel):
    for_everyone: bool = False


class MessageViewOnceBody(BaseModel):
    attachment_index: int = Field(ge=0)


class MessageRequestCreateBody(BaseModel):
    target_user_id: str
    text: str = Field(min_length=1, max_length=1000)


class MessageRequestRespondBody(BaseModel):
    accept: bool


class GroupUpdateBody(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    avatar: Optional[str] = Field(default=None, max_length=1000)
    description: Optional[str] = Field(default=None, max_length=300)
    only_admins_can_edit: Optional[bool] = None
    only_admins_can_invite: Optional[bool] = None


class ChatPreferencesBody(BaseModel):
    disappearing_hours: Optional[int] = Field(default=None, ge=1, le=168)
    theme_key: Optional[str] = Field(default=None, max_length=40)


class GroupMembersBody(BaseModel):
    user_ids: List[str] = []


class GroupInviteLinkBody(BaseModel):
    expires_in_hours: int = Field(default=48, ge=1, le=168)


class ChatPublicKeyBody(BaseModel):
    public_key: str = Field(min_length=16, max_length=512)


class ChatCallCreateBody(BaseModel):
    mode: str = "voice"


class ChatCallRespondBody(BaseModel):
    accept: bool


class CommunityCreateBody(BaseModel):
    name: str
    description: str = ""
    cover: Optional[str] = None
    is_public: bool = True


class CommunityPostBody(BaseModel):
    media_url: str = Field(min_length=1, max_length=1000)
    caption: str = Field(default="", max_length=2200)
    type: str = "post"


class PushTokenBody(BaseModel):
    expo_push_token: str


class SubscriptionPlanCreate(BaseModel):
    title: str
    description: str = ""
    price_inr: int
    period_days: int = 30


class OrderCreate(BaseModel):
    plan_id: str


class OrderVerify(BaseModel):
    order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class CloudinarySignBody(BaseModel):
    folder: str = "posts"
    resource_type: str = "image"


class AgoraTokenBody(BaseModel):
    channel: str
    role: str = "audience"
