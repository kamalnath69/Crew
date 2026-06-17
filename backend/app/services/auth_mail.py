import asyncio
import hashlib
import logging
import random
import smtplib
import uuid
from datetime import datetime, timedelta
from email.message import EmailMessage
from html import escape

from app.config import SMTP_FROM, SMTP_HOST, SMTP_PASSWORD, SMTP_PORT, SMTP_TLS, SMTP_USER
from app.db import db
from app.utils import ensure_utc, now_utc


logger = logging.getLogger("crew.auth")

VERIFY_EMAIL_PURPOSE = "verify_email"
RESET_PASSWORD_PURPOSE = "reset_password"
TWO_FACTOR_LOGIN_PURPOSE = "two_factor_login"
TWO_FACTOR_ENABLE_PURPOSE = "two_factor_enable"
AUTH_CODE_TTL_MINUTES = 15


def _smtp_ready() -> bool:
    return bool(SMTP_HOST and SMTP_PORT and SMTP_FROM)


def _build_code() -> str:
    return f"{random.randint(0, 999999):06d}"


def _hash_code(email: str, purpose: str, code: str) -> str:
    base = f"{email.lower().strip()}::{purpose}::{code.strip()}"
    return hashlib.sha256(base.encode()).hexdigest()


def render_email_template(*, eyebrow: str, title: str, intro: str, code: str | None = None, details: list[str] | None = None, footer: str) -> str:
    detail_items = "".join(
        f'<li style="margin:0 0 8px 0;color:#27272a;">{escape(detail)}</li>'
        for detail in (details or [])
    )
    code_block = (
        f"""
        <div style="margin:24px 0;padding:20px 16px;border-radius:20px;background:#ffffff;border:1px solid #e4e4e7;text-align:center;">
          <div style="font-size:12px;letter-spacing:2px;color:#991b1b;font-weight:700;text-transform:uppercase;margin-bottom:10px;">Confirmation code</div>
          <div style="font-size:36px;letter-spacing:10px;color:#111111;font-weight:800;">{escape(code)}</div>
        </div>
        """
        if code
        else ""
    )
    details_block = (
        f"""
        <div style="margin-top:22px;padding:18px;border-radius:18px;background:#fafafa;border:1px solid #e4e4e7;">
          <ul style="padding-left:18px;margin:0;">{detail_items}</ul>
        </div>
        """
        if detail_items
        else ""
    )
    return f"""
    <!doctype html>
    <html>
      <body style="margin:0;padding:0;background:#111111;font-family:Arial,Helvetica,sans-serif;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#111111;padding:32px 16px;">
          <tr>
            <td align="center">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#ffffff;border-radius:28px;overflow:hidden;border:1px solid #1f1f1f;">
                <tr>
                  <td style="padding:0;">
                    <div style="height:8px;background:linear-gradient(90deg,#7f1d1d,#dc2626,#111111);"></div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:34px 34px 30px 34px;">
                    <div style="font-size:12px;letter-spacing:2.4px;color:#991b1b;font-weight:800;text-transform:uppercase;">{escape(eyebrow)}</div>
                    <div style="font-size:32px;line-height:38px;color:#111111;font-weight:900;margin-top:10px;">{escape(title)}</div>
                    <div style="font-size:15px;line-height:25px;color:#3f3f46;margin-top:18px;">{escape(intro)}</div>
                    {code_block}
                    {details_block}
                    <div style="font-size:13px;line-height:22px;color:#71717a;margin-top:24px;">{escape(footer)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
    """


def _send_email_sync(to_email: str, subject: str, body_text: str, body_html: str | None = None) -> None:
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = SMTP_FROM
    message["To"] = to_email
    message.set_content(body_text)
    if body_html:
        message.add_alternative(body_html, subtype="html")

    if not _smtp_ready():
        logger.warning("SMTP is not configured. Skipping auth email to %s", to_email)
        logger.info("Email subject: %s | body: %s", subject, body_text.replace("\n", " "))
        return

    if SMTP_TLS:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as smtp:
            smtp.starttls()
            if SMTP_USER:
                smtp.login(SMTP_USER, SMTP_PASSWORD)
            smtp.send_message(message)
        return

    with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=20) as smtp:
        if SMTP_USER:
            smtp.login(SMTP_USER, SMTP_PASSWORD)
        smtp.send_message(message)


async def send_email(to_email: str, subject: str, body_text: str, body_html: str | None = None) -> None:
    await asyncio.to_thread(_send_email_sync, to_email, subject, body_text, body_html)


def _code_email_copy(name: str, *, action_title: str, action_sentence: str, code: str, footer: str) -> tuple[str, str]:
    greeting = name.strip() or "there"
    plain = (
        f"Hi {greeting},\n\n"
        f"{action_sentence}\n\n"
        f"{code}\n\n"
        f"{footer}\n"
    )
    html = render_email_template(
        eyebrow="Crew account",
        title=action_title,
        intro=f"Hi {greeting}, {action_sentence.lower()}",
        code=code,
        details=[
            "This code expires in 15 minutes.",
            "If this request was not yours, you can ignore this email safely.",
        ],
        footer=footer,
    )
    return plain, html


async def send_welcome_email(*, email: str, name: str) -> None:
    greeting = name.strip() or "there"
    subject = "Welcome to Crew"
    text = (
        f"Hi {greeting},\n\n"
        "Your account is now ready. You can start posting clicks and clips, connect with your crew, and jump into live sessions.\n\n"
        "Welcome aboard.\n"
    )
    html = render_email_template(
        eyebrow="Welcome",
        title="Your Crew account is live",
        intro=f"Hi {greeting}, your account is ready. Start sharing progress, building your crew, and stepping into the live arena.",
        details=[
            "Your email is confirmed.",
            "Your security settings are now active.",
            "You can sign in from the app any time.",
        ],
        footer="You are all set to train, connect, and compete.",
    )
    await send_email(email, subject, text, html)


async def send_login_activity_email(*, email: str, name: str, created_at: datetime, device_name: str, ip_address: str, auth_method: str) -> None:
    greeting = name.strip() or "there"
    when = ensure_utc(created_at)
    when_display = when.strftime("%d %b %Y, %I:%M %p UTC") if when else "Unknown time"
    method_label = auth_method.replace("_", " ").title()
    subject = "New sign-in to your Crew account"
    text = (
        f"Hi {greeting},\n\n"
        "A new sign-in was detected for your Crew account.\n"
        f"Method: {method_label}\n"
        f"Device: {device_name or 'Unknown device'}\n"
        f"IP: {ip_address or 'Unknown IP'}\n"
        f"Time: {when_display}\n\n"
        "If this was not you, change your password and end all sessions right away.\n"
    )
    html = render_email_template(
        eyebrow="Security alert",
        title="A new sign-in was detected",
        intro=f"Hi {greeting}, we noticed a new sign-in on your Crew account.",
        details=[
            f"Method: {method_label}",
            f"Device: {device_name or 'Unknown device'}",
            f"IP address: {ip_address or 'Unknown IP'}",
            f"Time: {when_display}",
        ],
        footer="If this was not you, change your password and end all sessions immediately from Control Hub.",
    )
    await send_email(email, subject, text, html)


async def issue_auth_code(*, user_id: str, email: str, purpose: str, name: str) -> None:
    code = _build_code()
    now = now_utc()
    await db.auth_codes.delete_many(
        {
            "email": email.lower().strip(),
            "purpose": purpose,
            "consumed_at": None,
        }
    )
    await db.auth_codes.insert_one(
        {
            "code_id": f"code_{uuid.uuid4().hex[:12]}",
            "user_id": user_id,
            "email": email.lower().strip(),
            "purpose": purpose,
            "code_hash": _hash_code(email, purpose, code),
            "created_at": now,
            "expires_at": now + timedelta(minutes=AUTH_CODE_TTL_MINUTES),
            "consumed_at": None,
        }
    )

    if purpose == VERIFY_EMAIL_PURPOSE:
        subject = "Your Crew confirmation code"
        text, html = _code_email_copy(
            name,
            action_title="Confirm your email",
            action_sentence="Use this confirmation code to verify your Crew account.",
            code=code,
            footer="If you did not create this account, you can safely ignore this message.",
        )
        await send_email(email, subject, text, html)
        return

    if purpose == RESET_PASSWORD_PURPOSE:
        subject = "Reset your Crew password"
        text, html = _code_email_copy(
            name,
            action_title="Reset your password",
            action_sentence="Use this confirmation code to reset your Crew password.",
            code=code,
            footer="If you did not request a password reset, you can safely ignore this message.",
        )
        await send_email(email, subject, text, html)
        return

    if purpose == TWO_FACTOR_LOGIN_PURPOSE:
        subject = "Your Crew sign-in code"
        text, html = _code_email_copy(
            name,
            action_title="Approve this sign-in",
            action_sentence="Use this sign-in code to finish accessing your Crew account.",
            code=code,
            footer="Only enter this code if you just tried to sign in.",
        )
        await send_email(email, subject, text, html)
        return

    if purpose == TWO_FACTOR_ENABLE_PURPOSE:
        subject = "Confirm two-step protection"
        text, html = _code_email_copy(
            name,
            action_title="Enable two-step protection",
            action_sentence="Use this confirmation code to turn on two-step protection for Crew.",
            code=code,
            footer="If you did not request this change, you can safely ignore this message.",
        )
        await send_email(email, subject, text, html)
        return

    raise ValueError(f"Unsupported auth code purpose: {purpose}")


async def consume_auth_code(*, email: str, purpose: str, code: str) -> dict | None:
    now = now_utc()
    record = await db.auth_codes.find_one(
        {
            "email": email.lower().strip(),
            "purpose": purpose,
            "consumed_at": None,
        },
        sort=[("created_at", -1)],
    )
    if not record:
        return None
    if record.get("expires_at") and record["expires_at"] < now:
        return None
    if record.get("code_hash") != _hash_code(email, purpose, code):
        return None

    await db.auth_codes.update_one(
        {"code_id": record["code_id"]},
        {"$set": {"consumed_at": now}},
    )
    return record


async def has_pending_auth_code(*, email: str, purpose: str) -> bool:
    now = now_utc()
    record = await db.auth_codes.find_one(
        {
            "email": email.lower().strip(),
            "purpose": purpose,
            "consumed_at": None,
            "expires_at": {"$gt": now},
        },
        {"_id": 0, "code_id": 1},
    )
    return bool(record)
