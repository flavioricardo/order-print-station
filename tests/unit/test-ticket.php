<?php
use OrderPrintStation\Ticket;

t_eq( 'R$ 12,00', Ticket::plain( '<span class="amount">R&#36;&nbsp;12,00</span>' ), 'price without HTML' );
t_eq( "Rua A\nCentro", Ticket::plain( 'Rua A<br/>Centro' ), 'line break' );
t_eq( 'Anap0', Ticket::plain( "Ana\x1bp\x00\xc2\x9b0" ), 'no control bytes' );
t_eq( 'a < b & c', Ticket::plain( 'a &lt; b &amp; c' ), 'entities' );
t_eq( 'x', Ticket::plain( "<p>x</p>\n" ), 'paragraph wrapper' );
t_eq( "I <3 cake\nok", Ticket::clean( "I <3 cake\r\nok\x1b" ), 'typed text keeps its signs' );
t_eq( "caf\xc3\xa9", Ticket::clean( "caf\xc3\xa9" ), 'accents stay' );
t_eq( 'ab', Ticket::clean( "a\xffb" ), 'broken bytes are dropped' );
t_eq( 'I <3 cake', Ticket::clean( 'I &lt;3 cake' ), 'typed text stored with entities' );
t_eq( false, strpos( Ticket::clean( 'a&#27;b&#x1b;' ), "\x1b" ), 'no control byte hidden in an entity' );
