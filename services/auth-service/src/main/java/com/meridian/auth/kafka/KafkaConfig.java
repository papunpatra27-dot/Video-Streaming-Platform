package com.meridian.auth.kafka;

import org.apache.kafka.clients.admin.NewTopic;
import org.apache.kafka.common.TopicPartition;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.FixedBackOff;

@Configuration
public class KafkaConfig {

  @Bean
  public NewTopic authEventsTopic() {
    return TopicBuilder.name("meridian.auth.events").partitions(6).replicas(1).build();
  }

  @Bean
  public NewTopic securityAuditTopic() {
    return TopicBuilder.name("meridian.security.audit").partitions(6).replicas(1).build();
  }

  @Bean
  public NewTopic authEventsDlqTopic() {
    return TopicBuilder.name("meridian.auth.events.dlq").partitions(3).replicas(1).build();
  }

  @Bean
  public DefaultErrorHandler kafkaErrorHandler(KafkaOperations<Object, Object> template) {
    DeadLetterPublishingRecoverer recoverer = new DeadLetterPublishingRecoverer(
        template, (rec, ex) -> new TopicPartition(rec.topic() + ".dlq", rec.partition()));
    return new DefaultErrorHandler(recoverer, new FixedBackOff(1000L, 3L));
  }
}
