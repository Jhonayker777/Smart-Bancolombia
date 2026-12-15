package com.smartai.shared.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;

@Component
public class JwtFilter extends OncePerRequestFilter {
  private final JwtService jwt;
  public JwtFilter(JwtService jwt) { this.jwt = jwt; }
  @Override protected boolean shouldNotFilter(HttpServletRequest req) {
    return req.getRequestURI().startsWith(req.getContextPath() + "/api/auth/");
  }
  @Override protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
    String h=req.getHeader("Authorization");
    if (h != null && h.startsWith("Bearer ")) {
      Long uid=jwt.validate(h.substring(7));
      if (uid == null) {
        SecurityContextHolder.clearContext();
        res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        res.setContentType("application/json");
        res.getWriter().write("{\"error\":\"La sesión expiró o no es válida. Inicia sesión nuevamente.\"}");
        return;
      }
      SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(uid.toString(),null,AuthorityUtils.createAuthorityList("ROLE_USER")));
    }
    chain.doFilter(req,res);
  }
}
