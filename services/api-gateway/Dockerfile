FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml .
COPY api-gateway/pom.xml api-gateway/pom.xml
COPY auth-service/pom.xml auth-service/pom.xml
COPY streaming-service/pom.xml streaming-service/pom.xml
COPY billing-financing-service/pom.xml billing-financing-service/pom.xml
COPY api-gateway/src api-gateway/src
RUN mvn -B -pl api-gateway -DskipTests package

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S meridian && adduser -S meridian -G meridian
USER meridian
WORKDIR /app
COPY --from=build /workspace/api-gateway/target/api-gateway-*.jar app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-XX:+UseZGC", "-jar", "app.jar"]
