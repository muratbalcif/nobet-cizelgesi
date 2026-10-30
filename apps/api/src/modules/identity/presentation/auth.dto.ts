import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class EmailDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class CredentialsDto extends EmailDto {
  @IsString()
  @Length(1, 128)
  password!: string;
}

export class FirebaseSessionDto {
  @IsString()
  @Length(100, 8192)
  idToken!: string;
}

export class RegistrationDto extends CredentialsDto {
  @Length(12, 128)
  password = '';
}

export class ActionTokenDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  token!: string;
}

export class PasswordResetDto extends ActionTokenDto {
  @IsString()
  @Length(12, 128)
  password!: string;
}

export class RefreshTokenDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  refreshToken!: string;
}

export class LogoutDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  refreshToken?: string;
}
