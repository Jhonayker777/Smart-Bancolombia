package com.smartai.shared.security;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import javax.crypto.SecretKey;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import java.nio.charset.StandardCharsets;
import java.util.Date;

@Service
public class JwtService {
  private final SecretKey key; private final long expiration;
  public JwtService(@Value("${app.jwt.secret:}") String secret, @Value("${app.jwt.expiration-ms}") long expiration) {
    if (secret == null || secret.length() < 32) throw new IllegalStateException("JWT_SECRET debe tener al menos 32 caracteres y configurarse en el entorno.");
    this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8)); this.expiration = expiration;
  }
  public String generate(long uid) { Date now = new Date(); return Jwts.builder().subject(Long.toString(uid)).issuedAt(now).expiration(new Date(now.getTime()+expiration)).signWith(key).compact(); }
  public Long validate(String token) { try { return Long.valueOf(Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload().getSubject()); } catch (Exception e) { return null; } }
}
