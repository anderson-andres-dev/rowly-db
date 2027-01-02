# Un servidor SSH en la red de las bases de prueba: el salto de los tuneles
# (crates/server-tests/tests/tunnel.rs). Usuario y clave: rowly / rowly; la
# clave publica la pone la prueba.
FROM public.ecr.aws/docker/library/alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache openssh-server \
  && ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key \
  && adduser -D rowly \
  && echo rowly:rowly | chpasswd \
  && install -d -o rowly -g rowly -m 700 /home/rowly/.ssh
# Las pruebas fallan a proposito muchas veces seguidas: sin el castigo de
# OpenSSH 9.8, que deja de contestar a quien lo hace.
CMD ["/usr/sbin/sshd", "-D", "-e", "-o", "HostKey=/etc/ssh/ssh_host_ed25519_key", "-o", "AllowTcpForwarding=yes", "-o", "PermitRootLogin=no", "-o", "PerSourcePenalties=no"]
