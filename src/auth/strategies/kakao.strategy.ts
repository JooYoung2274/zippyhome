import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ConfigService } from "@nestjs/config";

// passport-kakao has no official @types package — use require
// eslint-disable-next-line @typescript-eslint/no-var-requires
const KakaoStrategyBase = require("passport-kakao").Strategy;

@Injectable()
export class KakaoStrategy extends PassportStrategy(
  KakaoStrategyBase,
  "kakao",
) {
  constructor(config: ConfigService) {
    super({
      clientID: config.get<string>("KAKAO_CLIENT_ID", ""),
      clientSecret: config.get<string>("KAKAO_CLIENT_SECRET", ""),
      callbackURL: config.get<string>(
        "KAKAO_CALLBACK_URL",
        "http://localhost:3000/api/auth/kakao/callback",
      ),
    });
  }

  async validate(
    _accessToken: string,
    _refreshToken: string,
    profile: any,
    done: (error: any, user?: any) => void,
  ): Promise<void> {
    const { id, username, _json } = profile;
    const email = _json?.kakao_account?.email;
    const profileImage = _json?.properties?.profile_image;
    done(null, {
      provider: "kakao" as const,
      providerId: String(id),
      email: email || `kakao_${id}@kakao.local`,
      name: username || _json?.properties?.nickname,
      profileImage,
    });
  }
}
