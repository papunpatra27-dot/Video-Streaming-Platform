FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml .
COPY api-gateway/pom.xml api-gateway/pom.xml
COPY auth-service/pom.xml auth-service/pom.xml
COPY streaming-service/pom.xml streaming-service/pom.xml
COPY billing-financing-service/pom.xml billing-financing-service/pom.xml
COPY auth-service/src auth-service/src
RUN mvn -B -pl auth-service -DskipTests package

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S meridian && adduser -S meridian -G meridian
USER meridian
WORKDIR /app
COPY --from=build /workspace/auth-service/target/auth-service-*.jar app.jar
EXPOSE 8081
ENTRYPOINT ["java", "-XX:+UseZGC", "-jar", "app.jar"]
