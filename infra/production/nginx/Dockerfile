FROM nginx:1.30.6-alpine3.24@sha256:0e52bd054126cdc040b1276c0af347aeb02a41b9cfe305d6094767ac30e97949

COPY --chown=101:101 default.conf /etc/nginx/conf.d/default.conf
RUN mkdir -p /var/cache/nginx /var/run /tmp \
    && chown -R 101:101 /var/cache/nginx /var/run /tmp

USER 101:101
EXPOSE 8080 8443
HEALTHCHECK --interval=15s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
