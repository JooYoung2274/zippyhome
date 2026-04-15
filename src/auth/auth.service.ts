import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { User, UserProvider } from './entities/user.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AuthResponseDto } from './dto/auth-response.dto';
import { JwtPayload } from './strategies/jwt.strategy';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const existing = await this.userRepo.findOne({ where: { email: dto.email } });
    if (existing) throw new ConflictException('이미 사용 중인 이메일입니다.');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.userRepo.save(
      this.userRepo.create({ email: dto.email, passwordHash }),
    );

    return this.buildTokens(user);
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const user = await this.userRepo.findOne({ where: { email: dto.email } });
    if (!user) throw new UnauthorizedException('이메일 또는 비밀번호가 올바르지 않습니다.');

    if (!user.passwordHash) throw new UnauthorizedException('이메일 또는 비밀번호가 올바르지 않습니다.');
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('이메일 또는 비밀번호가 올바르지 않습니다.');

    if (user.isBlacklisted) throw new UnauthorizedException('블랙리스트 처리된 계정입니다.');

    return this.buildTokens(user);
  }

  async findOrCreateOAuthUser(profile: {
    provider: UserProvider;
    providerId: string;
    email: string;
    name?: string;
    profileImage?: string;
  }): Promise<AuthResponseDto> {
    // 1. 같은 provider + providerId로 찾기
    let user = await this.userRepo.findOne({
      where: { provider: profile.provider, providerId: profile.providerId },
    });

    if (!user) {
      // 2. 같은 이메일로 찾기 (기존 local 계정 연결)
      user = await this.userRepo.findOne({ where: { email: profile.email } });
      if (user) {
        this.logger.log(`OAuth 계정 연결: ${profile.email} (${profile.provider})`);
        user.provider = profile.provider;
        user.providerId = profile.providerId;
        if (profile.name) user.name = profile.name;
        if (profile.profileImage) user.profileImage = profile.profileImage;
        await this.userRepo.save(user);
      } else {
        // 3. 새 사용자 생성
        this.logger.log(`OAuth 신규 사용자 생성: ${profile.email} (${profile.provider})`);
        user = await this.userRepo.save(
          this.userRepo.create({
            email: profile.email,
            passwordHash: null,
            provider: profile.provider,
            providerId: profile.providerId,
            name: profile.name ?? null,
            profileImage: profile.profileImage ?? null,
          }),
        );
      }
    }

    if (user.isBlacklisted) throw new UnauthorizedException('블랙리스트 처리된 계정입니다.');

    return this.buildTokens(user);
  }

  async refresh(refreshToken: string): Promise<Pick<AuthResponseDto, 'accessToken'>> {
    if (!refreshToken) throw new UnauthorizedException('Refresh token이 필요합니다.');

    let payload: JwtPayload;
    try {
      payload = this.jwtService.verify(refreshToken, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET', 'changeme-refresh'),
      });
    } catch {
      throw new UnauthorizedException('유효하지 않은 refresh token입니다.');
    }

    const user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException();

    const newPayload: JwtPayload = { sub: user.id, email: user.email, role: user.role };
    const accessToken = this.jwtService.sign(newPayload, { expiresIn: '15m' });
    return { accessToken };
  }

  private buildTokens(user: User): AuthResponseDto {
    const payload: JwtPayload = { sub: user.id, email: user.email, role: user.role };

    const accessToken = this.jwtService.sign(payload, { expiresIn: '15m' });
    const refreshToken = this.jwtService.sign(payload, {
      secret: this.config.get<string>('JWT_REFRESH_SECRET', 'changeme-refresh'),
      expiresIn: '7d',
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name ?? null,
        profileImage: user.profileImage ?? null,
      },
    };
  }
}
